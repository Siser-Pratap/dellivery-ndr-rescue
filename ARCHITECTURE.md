# Architecture

How the NDR rescue agent is built, and why. To run it or put it online, see the [README](README.md).

## Overview

One Node process does everything: it polls the TMS, runs the conversations, and serves the customer chat and the desk screen. It uses no runtime packages, no build step and no LLM. Node 24 runs the TypeScript directly and includes SQLite.

```mermaid
flowchart LR
  customer([Customer]) --> chat[Chat page]
  ops([Ops desk]) --> screen[Desk screen]
  chat --> desk[Desk: links, queues, conversations]
  screen --> desk
  poller[Poller] -->|new and closed NDRs| desk
  desk --> flow[Conversation flow]
  flow --> rules[Rules, intent and address parser]
  desk --> store[(SQLite)]
  flow -->|confirmed writes| client[TMS client]
  poller --> client
  client --> tms[(TMS)]
```

## From a failed delivery to a booking

1. The poller reads every page of the open NDR feed. The TMS webhook drops events, so it isn't used.
2. Each new NDR gets a private chat link. The desk copies it and sends it to the customer.
3. The customer opens the link. The TMS is asked whether they opted out or the NDR is closed, and then the agent sends its first message.
4. The agent asks only for what is missing, then repeats it back for confirmation.
5. After a yes, it writes to the TMS and checks in the reply that the change was saved.
6. A re-attempt or a return ends the conversation. After an address or payment change the NDR is still open, so the agent goes on to book a re-attempt.

## Parts

| Part | What it does |
| --- | --- |
| [src/server.ts](src/server.ts) | Starts everything: store, desk, web server, silence check and polling |
| [src/app.ts](src/app.ts) | Sends `/chat` requests to the customer chat and the rest to the desk screen |
| [src/tms/](src/tms) | TMS client with rate limits and retries, and the poller |
| [src/conversation/desk.ts](src/conversation/desk.ts) | Owns all links and conversations, and handles each conversation's messages in turn |
| [src/conversation/flow.ts](src/conversation/flow.ts) | Decides the reply to a message and when to write to the TMS |
| [src/conversation/takeover.ts](src/conversation/takeover.ts) | Desk actions: take over, reply, hand back and finish |
| [src/conversation/intent.ts](src/conversation/intent.ts), [src/when.ts](src/when.ts) | Read what the customer wants, and the day and time |
| [src/conversation/language.ts](src/conversation/language.ts), [messages.ts](src/conversation/messages.ts) | Detect the language, and hold the fixed replies in all four |
| [src/conversation/store.ts](src/conversation/store.ts) | Saves links and conversations to SQLite |
| [src/address/parser.ts](src/address/parser.ts) | Finds house and street, landmark and pincode |
| [src/rules/](src/rules) | STOP, abuse and discount checks, and the dates that can be booked |
| [src/chat/](src/chat) | Customer chat page and its API |
| [src/desk/](src/desk), [src/home/](src/home) | Desk screen, its numbers, sign-in and the home page |
| [src/demo/](src/demo) | Made-up customers and a stand-in TMS |

## Conversation stages

```mermaid
stateDiagram-v2
  [*] --> open: customer opens the link
  open --> done: re-attempt or return saved
  open --> closed: abuse, or the NDR closed in the TMS
  open --> ops: agent is stuck, no reply, or a write failed
  done --> ops: customer writes again
  closed --> ops: customer writes again
  ops --> open: handed back
  ops --> done: desk finishes with an outcome
  ops --> closed: desk finishes without one
```

- **STOP** moves a conversation from any stage to `opted_out`, which is final.
- The desk can take over at any stage except `opted_out`. In `ops` the agent stays quiet.
- After the end, a thank-you or an insult gets no reply, and a possible opt-out is asked about. Anything else goes to the desk.

### How a message is handled

The order matters, and the first match wins:

1. STOP
2. Abuse, a possible opt-out, or a demand for a discount
3. A yes to what the agent last asked to confirm
4. An address
5. A return, a day and time, or paying online
6. Anything else: ask again. After two messages in a row that get no further, the desk takes over.

A customer who is silent for an hour gets one reminder. After another hour the desk takes over.

## No duplicate or lost writes

| Risk | What prevents it |
| --- | --- |
| Customer sends "yes" twice | One conversation's messages are handled strictly in turn |
| Page resends a message after a lost connection | Each message has an id and is handled once |
| A retry reaches the TMS twice | The idempotency key is `<ndr id>-<kind of write>`, the same on every try |
| The TMS answers 200 but keeps older details | Every reply is compared with what was asked for |
| The slot has passed by the time of the yes | The date is checked again just before writing |
| Server stops in the middle of a write | The write is noted in the database first. After a restart the desk is asked to check it. |
| STOP arrives during a slow write | STOP jumps the queue. The customer gets one confirmation and nothing after it. |

When a write may not have been saved, the customer isn't told it was. The conversation goes to the desk.

## TMS limits and failures

- The TMS allows 30 requests a minute. Sweeps get 10 and customer actions get 20, so a sweep can't hold up a customer.
- Network errors, timeouts, 429 and 5xx are tried up to 5 times with growing waits. A 429 waits as long as the TMS asks.
- Sweeps start a minute after the last one ends. About 2,000 open NDRs take around four minutes to read.
- An NDR counts as closed after it is missing from two complete sweeps in a row, because one can slip between pages. An empty feed is ignored as a likely fault.

## Data

SQLite has two tables, `links` and `conversations`. Each row is an id and a JSON document. Everything is loaded into memory at startup and saved after every step, so **only one server may use a database file**.

The file holds names, phone numbers and addresses. Only its owner can read it, and git ignores it.

## Security and privacy

- **Chat links** hold a random 128-bit secret after the `#`, which browsers never send in the address, so it stays out of access logs. They end after 30 days.
- **Desk sign-in** uses one shared password and each person's own name. A signed, HTTP-only cookie lasts 12 hours. The signing key is in memory, so a restart signs everyone out.
- **Guests** need no password and can do everything the desk can. The server allows them only with the TMS sandbox, where the data is made up.
- **Pages** load nothing from other sites, and a content security policy blocks inline scripts.
- **Logs** hold no customer details. Errors are logged by kind, or by TMS status code.
- **Customer messages** never leave the server for an AI service.

## Main decisions

| Decision | Why | Cost |
| --- | --- | --- |
| Fixed rules instead of an LLM | Addresses and phone numbers must stay private, and replies must never promise a discount | Unusual wording goes to the desk |
| Polling instead of the webhook | The webhook drops events | A new NDR can take about five minutes to appear |
| One process with SQLite | Nothing else to run, and simple ordering of messages | Can't be spread over several servers |
| The page refreshes instead of holding a connection | Survives poor mobile connections | Short delay before desk replies appear |

## Demo setup

[scripts/hosted.ts](scripts/hosted.ts) is what Render runs. With a `TMS_API_KEY` it starts the real server, and without one a demo on the stand-in TMS.

With `SAMPLE_CHATS=true` the real server also loads example chats. [src/demo/sample.ts](src/demo/sample.ts) sends their TMS calls to the stand-in, so they never reach the real TMS.

## Checks

- `npm test` covers the TMS client, address parser, rules, intent, flow, desk and chat.
- `npm run eval` plays the 300 sample conversations and compares the results with the expected ones. It needs the pilot pack in `data/`, which git ignores.
- `npm run probe` tries the TMS sandbox itself. The findings are in [docs/discovery-note.md](docs/discovery-note.md).

## Limits

- Chat links are copied and sent by hand. Nothing goes out by SMS or WhatsApp, so a reminder is only seen on the chat page.
- The TMS gives no delivery result yet, so the desk screen counts bookings, not deliveries.
- The free Render plan loses the database when it sleeps or restarts.
- The Hindi, Hinglish and Tamil replies haven't been checked by a native speaker.
