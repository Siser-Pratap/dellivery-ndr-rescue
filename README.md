# Dellivery NDR rescue agent

A chat agent that turns failed cash-on-delivery attempts (NDRs) into correct updates in Dellivery's transport system (TMS), with no duplicate writes.

## Status

Working:

- TMS client with rate limiting, retries and a required idempotency key on every write
- Poller that sweeps the open NDR feed
- Server with `GET /health`
- Local address parser that returns house and street, landmark and pincode, and leaves out anything unclear so the agent asks for it
- Local rules for STOP, abuse and discount demands, with fixed replies in all four languages
- Re-attempt date check that never books a Sunday

Not built yet:

- [ ] TMS probe (see the [discovery note](docs/discovery-note.md))
- [ ] Persistent storage for events and conversations
- [ ] Conversations for all five failure reasons, in English, Hindi, Hinglish and Tamil
- [ ] Pincode serviceability checks with the TMS
- [ ] Wire the STOP, abuse, discount and date rules into conversations
- [ ] One reminder, then handover to the ops desk
- [ ] Eval on the 300 samples plus about 50 edge cases
- [ ] Ops console: takeover, rescues and cost per rescue
- [ ] Deployment

## Run it

Needs Node 24 or later.

```bash
npm install
cp .env.example .env   # then add your TMS sandbox key
npm run dev
```

`npm test` runs the tests and `npm run typecheck` checks types. Pilot pack files go in `data/`, which git ignores.

## Rules the agent must follow

- **Poll first.** The webhook drops events. Sweeps use 10 of the 30 requests a minute; the other 20 are for writes and lookups.
- **No addresses or phone numbers go to the LLM or into logs.** Addresses are parsed locally.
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
