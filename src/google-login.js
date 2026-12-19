'use strict'
const {randomBytes,createHash}=require('node:crypto')

const random=()=>randomBytes(32).toString('base64url')
const clean=email=>typeof email==='string'?email.trim().toLowerCase():''
const LOGIN_SECONDS=300, SESSION_SECONDS=8*60*60

// The display name and invitation order may change without moving past usage
// or messages to a different member. Keep email addresses on the server.
const memberId=email=>'g-'+createHash('sha256').update(email).digest('hex').slice(0,32)
function defaultName(email){
  const local=email.split('@')[0].split('+')[0]
  return local.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    .map(word=>word[0].toUpperCase()+word.slice(1)).join(' ')||'Member'
}
function parseMembers(value){
  if(typeof value!=='string'||!value.trim())throw new Error('Set TEAM_MEMBER_EMAILS to the invited Google accounts')
  const members={}
  for(const item of value.split(',')){
    const entry=item.trim()
    const named=/^([^<>]+?)\s*<([^<>]+)>$/.exec(entry)
    const email=clean(named?named[2]:entry)
    if(/[\x00-\x1f\x7f]/.test(entry)||!/^([^@\s<>,.]+\.)*[^@\s<>,.]+@([a-z0-9-]+\.)+[a-z0-9-]+$/.test(email)){
      throw new Error('Use an email or Name <email> for each entry in TEAM_MEMBER_EMAILS')
    }
    const id=memberId(email)
    if(Object.hasOwn(members,id))throw new Error('Duplicate email in TEAM_MEMBER_EMAILS')
    members[id]={name:named?named[1].trim():defaultName(email),email}
  }
  return members
}

// This module is lazy-loaded. Offline modes never need OAuth configuration.
function googleConfig(env){
  const clientId=env.TEAM_GOOGLE_CLIENT_ID?.trim()
  const clientSecret=env.TEAM_GOOGLE_CLIENT_SECRET?.trim()
  if(!clientId?.endsWith('.apps.googleusercontent.com')||!clientSecret){
    throw new Error('Google login requires TEAM_GOOGLE_CLIENT_ID and TEAM_GOOGLE_CLIENT_SECRET')
  }
  const members=parseMembers(env.TEAM_MEMBER_EMAILS)
  const {OAuth2Client}=require('google-auth-library')
  const oauth=new OAuth2Client({clientId,clientSecret})
  return {
    members,
    client:{
      authorization({state,nonce,challenge,redirectUri}){
        return oauth.generateAuthUrl({
          redirect_uri:redirectUri,scope:['openid','email'],prompt:'select_account',
          state,nonce,code_challenge:challenge,code_challenge_method:'S256'
        })
      },
      async verify({code,verifier,redirectUri}){
        const {tokens}=await oauth.getToken({code,codeVerifier:verifier,redirect_uri:redirectUri})
        if(!tokens.id_token)return null
        const ticket=await oauth.verifyIdToken({idToken:tokens.id_token,audience:clientId})
        const claims=ticket.getPayload()
        if(!claims||!['accounts.google.com','https://accounts.google.com'].includes(claims.iss)||
           claims.aud!==clientId||(claims.azp&&claims.azp!==clientId)||
           !(claims.exp>Math.floor(Date.now()/1000)))return null
        return claims
      }
    }
  }
}

// Only the short-lived browser binding must survive Google's cross-site GET.
// With a configured TLS proxy, __Host- also disallows Domain and requires /.
function cookieName(req,kind,secure){return (secure?'__Host-':'')+'tc_'+req.socket.localPort+'_'+kind}
function cookie(req,kind,secure){
  const prefix=cookieName(req,kind,secure)+'='
  return req.headers.cookie?.split(/;\s*/).find(part=>part.startsWith(prefix))?.slice(prefix.length)
}
function setCookie(req,res,kind,value,seconds,secure){
  const path=secure?'/':kind==='flow'?'/auth/google/callback':'/api'
  const sameSite=kind==='flow'?'Lax':'Strict'
  const flags='; HttpOnly; Max-Age='+seconds+'; Path='+path+'; SameSite='+sameSite+(secure?'; Secure':'')
  res.appendHeader('Set-Cookie',cookieName(req,kind,secure)+'='+value+flags)
}
function purge(map){
  for(const [key,row] of map)if(row.expires<=Date.now())map.delete(key)
}

class GoogleLogin{
  #pending=new Map()
  #sessions=new Map()
  #allow=new Map()
  #secure
  constructor(store,{client,members},secure=false){
    this.store=store
    this.client=client
    this.#secure=secure
    for(const [id,member] of Object.entries(members??{})){
      const email=clean(member?.email)
      if(!email||id!==memberId(email))throw new Error('Invalid Google member configuration')
      this.#allow.set(email,id)
    }
    if(!this.#allow.size)throw new Error('Set TEAM_MEMBER_EMAILS to the invited Google accounts')
    for(const id of this.#allow.values())store.run('INSERT OR IGNORE INTO google_slots(actor) VALUES(?)',id)
  }
  start(req,res,origin){
    purge(this.#pending)
    if(this.#pending.size>=100)throw new Error('Too many login attempts')
    const state=random(),binding=random(),verifier=random(),nonce=random()
    const redirectUri=origin+'/auth/google/callback'
    const challenge=createHash('sha256').update(verifier).digest('base64url')
    const url=this.client.authorization({state,nonce,challenge,redirectUri})
    this.#pending.set(state,{nonce,verifier,redirectUri,binding,expires:Date.now()+LOGIN_SECONDS*1000})
    setCookie(req,res,'flow',binding,LOGIN_SECONDS,this.#secure)
    return {url}
  }
  async finish(req,res,params){
    const state=params.get('state'),code=params.get('code')
    const item=this.#pending.get(state)
    if(!item||params.getAll('state').length!==1||cookie(req,'flow',this.#secure)!==item.binding)return false
    this.#pending.delete(state)
    setCookie(req,res,'flow','',0,this.#secure)
    if(!code||params.getAll('code').length!==1||item.expires<=Date.now()||params.has('error'))return false
    const {verifier,redirectUri}=item
    const claims=await this.client.verify({code,verifier,redirectUri})
    if(!claims||claims.nonce!==item.nonce||claims.email_verified!==true||
       typeof claims.sub!=='string'||!claims.sub.trim()||item.expires<=Date.now())return false
    const email=clean(claims.email)
    const actor=this.#allow.get(email)
    if(!actor||(!email.endsWith('@gmail.com')&&!(typeof claims.hd==='string'&&claims.hd.trim())))return false
    // Bind once. The UNIQUE subject constraint also covers removed members.
    // Never transfer a binding to a recycled address or a second invitation.
    this.store.run('UPDATE OR IGNORE google_slots SET subject=? WHERE actor=? AND subject IS NULL AND revoked=0',claims.sub,actor)
    const row=this.store.get('SELECT subject,revoked FROM google_slots WHERE actor=?',actor)
    if(!row||row.revoked||row.subject!==claims.sub)return false
    purge(this.#sessions)
    const id=random()
    this.#sessions.set(id,{actor,expires:Date.now()+SESSION_SECONDS*1000})
    setCookie(req,res,'session',id,SESSION_SECONDS,this.#secure)
    return true
  }
  sessionId(req){return cookie(req,'session',this.#secure)}
  actor(req){return this.sessionActor(this.sessionId(req))}
  sessionActor(id){
    const login=this.#sessions.get(id)
    if(!login)return
    if(login.expires<=Date.now()){this.#sessions.delete(id);return}
    if(this.store.get('SELECT revoked FROM google_slots WHERE actor=?',login.actor)?.revoked!==0)return
    return login.actor
  }
  logout(req,res){
    this.#sessions.delete(cookie(req,'session',this.#secure))
    setCookie(req,res,'session','',0,this.#secure)
  }
}
module.exports={GoogleLogin,googleConfig,parseMembers}
