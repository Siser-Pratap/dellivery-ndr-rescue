import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../http.ts";

export const MIN_PASSWORD_LENGTH = 12;
const COOKIE = "ndr_session";
const LIFETIME_S = 12 * 3600;
const WRONG_PASSWORD_WAIT_MS = 500;

export interface User {
  name: string;
  /** Guests see everything and can open chat links, but can't act for the desk. */
  guest: boolean;
}

/**
 * Sign-in for the desk screen: one shared password for the desk and, if set, one for guests.
 * A signed cookie holds who it is. The signing key lives in memory, so a restart signs everyone out.
 */
export class Sessions {
  #password: string | null;
  #guestPassword: string | null;
  #key = randomBytes(32);

  constructor(password: string | null, guestPassword: string | null) {
    if (password !== null && password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`The desk password needs at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    if (guestPassword !== null && guestPassword === password) throw new Error("The guest password must differ from the desk password");
    this.#password = password;
    // Turned off rather than stopping the server, so the desk can still work.
    const usable = guestPassword !== null && guestPassword.length >= MIN_PASSWORD_LENGTH;
    if (guestPassword && !usable) console.warn(`GUEST_PASSWORD needs at least ${MIN_PASSWORD_LENGTH} characters, so guest sign-in is off`);
    this.#guestPassword = usable ? guestPassword : null;
  }

  /** Who sent the request, or null when nobody is signed in. Without a password everyone is the desk. */
  user(req: IncomingMessage): User | null {
    if (this.#password === null) return { name: "Demo desk", guest: false };
    const value = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)\\.([\\w-]+)`).exec(req.headers.cookie ?? "");
    if (!value || !same(value[2]!, this.#sign(value[1]!))) return null;
    const { name, guest, until } = JSON.parse(Buffer.from(value[1]!, "base64url").toString("utf8"));
    return until > Date.now() ? { name, guest } : null;
  }

  /** What the home page may know before anyone signs in. Never a password. */
  describe(req: IncomingMessage) {
    const user = this.user(req);
    return { user: user && { name: user.name }, needsPassword: this.#password !== null, guests: this.#password !== null && this.#guestPassword !== null };
  }

  async signIn(req: IncomingMessage, res: ServerResponse, { name, password, asGuest }: Record<string, unknown>): Promise<void> {
    const typed = typeof password === "string" ? password : "";
    const isDesk = this.#password !== null && same(typed, this.#password);
    // The button on the home page needs no password. Typing the guest password works too.
    const guest = !isDesk && this.#guestPassword !== null && (asGuest === true || same(typed, this.#guestPassword));
    if (!isDesk && !guest) {
      await new Promise((resolve) => setTimeout(resolve, WRONG_PASSWORD_WAIT_MS));
      throw new HttpError(401, "That password isn't right.");
    }
    const given = typeof name === "string" ? name.trim().slice(0, 60) : "";
    if (!given && !guest) throw new HttpError(400, "Enter your name, so others can see who is handling a chat.");
    const user: User = { name: guest ? (given ? `${given} (guest)` : "Guest") : given, guest };
    const data = Buffer.from(JSON.stringify({ ...user, until: Date.now() + LIFETIME_S * 1000 })).toString("base64url");
    setCookie(req, res, `${data}.${this.#sign(data)}`, LIFETIME_S);
  }

  signOut(req: IncomingMessage, res: ServerResponse): void {
    setCookie(req, res, "", 0);
  }

  #sign(data: string): string {
    return createHmac("sha256", this.#key).update(data).digest("base64url");
  }
}

function setCookie(req: IncomingMessage, res: ServerResponse, value: string, maxAge: number): void {
  // The host ends HTTPS before the request gets here, and says so in this header.
  const secure = req.headers["x-forwarded-proto"]?.toString().startsWith("https") ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`);
}

/** Takes the same time whatever the difference. */
function same(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}
