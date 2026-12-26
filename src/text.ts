// \b only knows ASCII letters, so word edges are spelled out to work for Hindi and Tamil.
export const START = String.raw`(?<![\p{L}\p{M}\p{N}])`;
export const END = String.raw`(?![\p{L}\p{M}\p{N}])`;

/** Matches any of the `|`-separated alternatives as whole words. */
export const words = (list: string, flags = "iu") => new RegExp(`${START}(?:${list})${END}`, flags);
