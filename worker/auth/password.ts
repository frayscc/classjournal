import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { z } from "zod";

export const passwordInput = z.string().max(128).refine((value) => {
  if (Array.from(value).length < 15 || value.trim().length < 15) return false;
  const compact = value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  return compact.length >= 8 && !/^(.)\1+$/u.test(compact) &&
    !/^(?:password|qwerty|classjournal|letmein|changeme|123456|admin|correcthorsebatterystaple)[0-9]*$/u.test(compact);
}, "请输入至少 15 个字符，避开常见密码、数字顺序和重复字符");

export function passwordHasher(secret: string) {
  async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
    const encoder = new TextEncoder();
    const pepper = await crypto.subtle.importKey(
      "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const input = await crypto.subtle.sign("HMAC", pepper, encoder.encode("classjournal-password-v1\0" + password.normalize("NFC")));
    const key = await crypto.subtle.importKey("raw", input, "PBKDF2", false, ["deriveBits"]);
    return Buffer.from(await crypto.subtle.deriveBits({
      name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000,
    }, key, 256));
  }
  return {
    async hash(password: string) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      return "cj1:" + Buffer.from(salt).toString("hex") + ":" + (await derive(password, salt)).toString("hex");
    },
    async verify({ hash, password }: { hash: string; password: string }) {
      const parsed = /^cj1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(hash);
      if (!parsed) return false;
      const salt = new Uint8Array(Buffer.from(parsed[1], "hex"));
      return timingSafeEqual(await derive(password, salt), Buffer.from(parsed[2], "hex"));
    },
  };
}
