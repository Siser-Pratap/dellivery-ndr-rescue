# Dellivery NDR rescue agent

A chat agent that turns failed cash-on-delivery attempts (NDRs) into correct updates in Dellivery's transport system (TMS), with no duplicate writes.

[ARCHITECTURE.md](ARCHITECTURE.md) explains how it is built and why.

## Status

Working:

- TMS client with rate limiting, retries and a required idempotency key on every write
- Poller that sweeps the open NDR feed
- Server with `GET /health`
- Local address parser that returns house and street, landmark and pincode, and leaves out anything unclear so the agent asks for it
- Local rules for STOP, abuse and discount demands, with fixed replies in all four languages
- Conversation flow in four languages: confirms before every write, sends one reminder, then hands over to the ops desk
- Checks every TMS reply, so a customer is never told about a change that wasn't saved
- Re-attempt date check that never books a Sunday
- Conversations saved in a SQLite file. If the server stops in the middle of a TMS write, the desk is asked to check it.
- Customer chat page in four languages, opened from a private link
- Ops desk screen: read every conversation, take over, reply, hand back or finish, with counts and cost

Not built yet:

- [ ] Sending the chat links by SMS or WhatsApp. For now the desk copies and sends them.
- [ ] Telling a customer about a new message after they close the chat page. This includes the reminder.
- [ ] Delivery status from the TMS, so the screen can show actual deliveries
- [ ] A native speaker's check of the Hindi, Hinglish and Tamil messages
- [ ] Hosting that keeps its database

## Run it

Needs Node 24 or later.

```bash
npm install
cp .env.example .env   # then add your TMS sandbox key
npm run dev
```

To chat with the agent in the terminal against a stand-in TMS, give a failure reason and a city:

```bash
npm run chat -- ADDRESS_ISSUE Pune
```

To try the desk screen and the customer chat with made-up customers, run this and open http://localhost:3000. Then open a chat link from **Not started** in another window to be the customer:

```bash
npm run demo
```

`npm run eval` scores the agent on the 300 sample conversations. `npm test` runs the tests and `npm run typecheck` checks types. Pilot pack files go in `data/`, which git ignores.

## Put it online

[render.yaml](render.yaml) sets the app up on [Render](https://render.com)'s free plan, with HTTPS and a sign-in.

1. Sign in to Render with GitHub and give it access to this repository.
2. Choose **New > Blueprint**, pick this repository and apply it.
3. When it is live, open the service's **Environment** tab and copy `DESK_PASSWORD`.
4. Open the service's address. Sign in with any name and that password, or continue as a guest if you added a `GUEST_PASSWORD` there.

It starts with made-up customers only. To connect it to the TMS sandbox, add `TMS_API_KEY` in the same **Environment** tab and save. Render restarts, and the open NDRs fill **Not started** within about five minutes. Remove the key to go back to the demo.

Before showing it to someone:

- The free plan sleeps after 15 minutes without visitors and takes about a minute to wake, so open it shortly beforehand.
- Sleeping and every push to `main` reset it. Conversations start afresh and old chat links stop working.
- Everyone who signs in shares the same conversations.

This is for test data only. A server for real customers needs a disk that keeps its database, which the free plan doesn't have.

## Customer chat

Every open NDR gets a private link such as `https://your-server/chat#secret`. The desk copies it from **Not started** and sends it to the customer.

- The conversation starts when the customer opens the link, so the reminder and response times count from then.
- Anyone with the link can read and write in that chat, so send it only to the customer.
- A link stops working after 30 days, or if it hasn't been opened when the TMS closes the NDR.
- Before a chat starts or a link is copied, the TMS is asked whether the customer opted out or the NDR is closed.
- After STOP, all of that customer's conversations end and their unopened links stop working. The TMS is told only about the shipment they replied to.

## Ops desk screen

Set `DESK_PASSWORD` in `.env` and open the server's address. The home page has the sign-in form, where each person gives their own name and the shared password. They stay signed in for 12 hours, or until the server restarts. Use HTTPS anywhere but your own computer.

With `GUEST_PASSWORD` set (at least 12 characters), the home page has a **Continue as guest** button that needs no password. Anyone with the address can then see every customer, phone numbers and addresses included, and do everything the desk can: take over, reply, hand back and finish. Their name shows that they are a guest. The server allows this only with the TMS sandbox.

- **Finish** only records what the desk already did in the TMS. It writes nothing there itself.
- **Re-attempts booked** is not a count of deliveries. The screen shows deliveries as not known until the TMS status is connected.
- **Cost per booked re-attempt** is every message sent, including in failed conversations, times `MESSAGE_COST_INR`. It leaves out staff time and hosting.
- With `SAMPLE_CHATS=true` the server starts with 14 made-up chats, marked "(example)". They count in the numbers but never reach the TMS. This works only with the TMS sandbox.
- Run one server per database file. The file holds customer names, phone numbers and addresses.

## Rules the agent must follow

- **Poll first.** The webhook drops events. Sweeps use 10 of the 30 requests a minute; the other 20 are for writes and lookups.
- **No addresses or phone numbers go to an LLM or into logs.** The agent uses no LLM, and addresses are parsed locally.
- **Confirm, then write.** Ask only for what's missing and write to the TMS on the customer's yes.
- **STOP is final.** Call the opt-out endpoint and never message that customer again.
- **Abuse and discount demands write nothing to the TMS.** Never promise a discount, refund or free delivery.
- **Re-attempts are today to 3 days ahead (IST), never on a Sunday.** Offer Monday instead, or Saturday when Monday is more than 3 days away.
- **Mirror the customer's language.**
- **One reminder, then the ops desk takes over.**

## Targets

| Measure | Target |
| --- | --- |
| First contact after a failed attempt | Within 30 minutes |
| Median time to resolve | Under 2 hours |
| RTO rate on pilot brands | From 31% to below 24% in 4 weeks |
| Re-attempt success | Above 70% in 4 weeks |
| Cost per rescued shipment, failed conversations included | Under ₹10 |
| Accuracy on the sample conversations | 98% |
