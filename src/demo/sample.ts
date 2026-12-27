import type { Tms } from "../conversation/flow.ts";

export const SAMPLE_ID = "DEMO-";

/** Whether an NDR or conversation is a made-up example. */
export const isSample = (id: string): boolean => id.startsWith(SAMPLE_ID);

const isSampleAwb = (awb: string) => awb.startsWith(`AWB-${SAMPLE_ID}`);

/**
 * Sends calls about examples to the stand-in, so they never reach the real TMS. A pincode check
 * doesn't say who it is for, so `loading` tells whether the examples are being played right now.
 */
export function keepSamplesOut(real: Tms, standIn: Tms, loading: () => boolean): Tms {
  const pick = (awb: string) => (isSampleAwb(awb) ? standIn : real);
  return {
    isServiceable: (pincode) => (loading() ? standIn : real).isServiceable(pincode),
    messagingState: (awb) => pick(awb).messagingState(awb),
    bookReattempt: (awb, ...rest) => pick(awb).bookReattempt(awb, ...rest),
    updateAddress: (awb, ...rest) => pick(awb).updateAddress(awb, ...rest),
    switchToPrepaid: (awb, ...rest) => pick(awb).switchToPrepaid(awb, ...rest),
    markRto: (awb, ...rest) => pick(awb).markRto(awb, ...rest),
    optOut: (awb, ...rest) => pick(awb).optOut(awb, ...rest),
  };
}
