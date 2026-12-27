# Discovery note

## Questions for Dellivery

1. **Which bases do the two failure rates use?** 18% of COD orders fail the first attempt, yet pilot brands have a 31% RTO rate. Either those brands are far worse than average or the rates are measured differently.
2. **How many attempts are allowed?** Half the feed is already on attempt 2, so those customers may need contacting first.
3. **What counts as rescued?** A scheduled re-attempt isn't a delivery, so the console should show the two separately.

## What the TMS probe showed (27 December 2026, sandbox)

- **An idempotency key reused with different details** gets a 200, and the TMS silently keeps the first ones. The agent therefore checks every reply against what it asked for.
- **An address or prepaid change** leaves the shipment in `NDR`, so it also needs a re-attempt booked.
- **A slot changed after confirming**, with a new key, replaces the earlier one. The agent still passes these requests to the desk.
- **NDR pages** hold the events in `data`.
- **The pincode endpoint** answers `valid` and `serviceable`. 400001 and 999999 are valid but not served.
- **Customers who opted out stay in the open NDR feed.** Only the shipment shows `opted_out`, and booking for them gives a 409. The agent checks it before a first message.

## Still to find out

- [ ] Whether an opt-out on one shipment covers the customer's other shipments in the TMS
- [ ] When each slot ends, so the agent doesn't offer one that has passed (assumed: noon, 5 pm and 9 pm)
