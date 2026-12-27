# Discovery note

## Questions for Dellivery

1. **Which bases do the two failure rates use?** 18% of COD orders fail the first attempt, yet pilot brands have a 31% RTO rate. Either those brands are far worse than average or the rates are measured differently.
2. **How many attempts are allowed?** Half the feed is already on attempt 2, so those customers may need contacting first.
3. **What counts as rescued?** A scheduled re-attempt isn't a delivery, so the console should show the two separately.

## To find out from the TMS probe

- [ ] What the TMS does when an idempotency key is reused with different details
- [ ] Whether an address or prepaid change also needs a re-attempt booked
- [ ] What happens when a customer changes their slot after confirming
- [ ] Which field holds the events in an NDR page (the docs only name `next_page`)
- [ ] What the pincode endpoint returns for a pincode Dellivery serves, and for one it doesn't
- [ ] Whether an opt-out on one shipment covers the customer's other shipments in the TMS
- [ ] When each slot ends, so the agent doesn't offer one that has passed (assumed: noon, 5 pm and 9 pm)
