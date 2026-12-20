# Coordinator memory benchmark for 1.2 and 1.3

These historical counts cover the earlier personal coordinator. The shared coordinator introduced in 1.4 uses a continuing Codex thread, attributed project discussions and additional tools. Its token usage varies with the conversation.

This offline benchmark compares the text Roundtable sends to Codex for a project with **40 research threads and 4,000 completed exchanges**. It also checks the handoff from a short excerpt back to its original exchange.

## Results

| Request | 1.2 prompt tokens | 1.3 prompt tokens | Reduction | 1.3 with tool estimate |
| --- | ---: | ---: | ---: | ---: |
| Which network did Alex test? | 18,628 | 1,842 | 90.1% | 1,961 |
| Where did Alex test network 13? | 18,630 | 1,844 | 90.1% | 1,963 |
| What was the result for condition 37 in network 13? | 18,675 | 1,851 | 90.1% | 1,970 |
| Generate a shared brief | 18,600 | 5,848 | 68.6% | 5,967 |
| What changed since the last brief? | 18,578 | 1,708 | 90.8% | 1,827 |
| Update a brief with three prior citations after ten new results | 18,581 | 2,745 | 85.2% | 2,864 |

The older 1.2 prompts were all 89,976 characters long. Counting the actual tokens gives slightly different results for each question. In 1.3 the source for condition 37 in network 13 moved from second to first place. The initial brief still covered all 40 threads. The question about changes retrieved exactly the ten exchanges added since the saved brief. Refreshing the brief retrieved the ten additions and three previously cited exchanges.

## Reproduce

Use a Git checkout with the [1.2 commit](https://github.com/HenryYuan2001/Roundtable/commit/91303b94e47d4e3ae0a1283cbfcc08d620291973) and [1.3 commit](https://github.com/HenryYuan2001/Roundtable/commit/01306a9671c759831ec11ad26da9613fb9a3db35) in its history, Node.js 24, and Python 3.12. The benchmark checks the SHA-256 digest of the 1.2 context builder and loads 1.3 from Git into a temporary directory. A source ZIP omits Git history.

In an activated Python virtual environment, run the following from the repository root.

```sh
python -m pip install tiktoken==0.14.0
python -c "import tiktoken; tiktoken.get_encoding('o200k_base')"
node scripts/benchmark-memory.js
```

The first two commands download the optional tokenizer and its vocabulary. The benchmark uses the cached vocabulary, a temporary in-memory SQLite workspace and synthetic English text. It needs no lab database, API key or model connection. Set the `PYTHON` environment variable to the interpreter path if needed. The application itself has no dependency on tiktoken.

## What the test checks

- Each thread has 100 exchanges. Each reply is 2,200 characters long. Alex contributed network 13 and Maya contributed all others. The questions and answers contain their network and condition numbers. The repetitive text makes the fixture reproducible.
- The project has a saved brief. Each question starts with empty personal history so that one test cannot change the next. For the brief row, the script calls the prompt builder directly to measure generation. In ordinary use, opening the saved brief adds zero model tokens.
- Both versions receive the same fixture. The script tokenizes each rendered prompt with `o200k_base`. It checks that the expected citation ranks first for every 1.3 question, confirms that the brief samples all 40 threads, and retrieves the complete reply for condition 37 in network 13.
- The final question follows ten new results in Alex's existing thread. Each goes from running to complete. The script checks that only ten new memory records were appended. Indexing and these synthetic updates require no language model.
- The refresh scenario gives the saved brief three source references and reruns the comparison with the same ten new results. The script checks that the selected sources match that set of thirteen exchanges exactly.

## What the numbers mean

The token counts measure the coordinator prompt, including the project evidence and the task instructions inside it. The benchmark can check source retrieval without grading any model answer. The results describe this fixture. Real projects vary with language, equations, source code, conversation history, notes and the amount of relevant evidence.

The `withTool` column separately estimates the extra input for offering the read-only `read_exchange` tool. It adds the change in developer instructions (23 tokens) and the tokenized JSON tool definition (96 tokens) observed with Codex 0.179.0 on a local model fixture, excluding variable IDs. The tokenizer sees those pieces separately. Invoking the tool for condition 37 returned another 461 tokens of JSON. A subsequent model request can also include earlier context.

The benchmark excludes common Codex instructions, runtime framing, model responses, reasoning, cache discounts and subsequent model requests. For actual costs, check the usage reported by the live provider.
