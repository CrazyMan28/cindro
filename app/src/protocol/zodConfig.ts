/**
 * Zod without its `new Function` fast path. The app's CSP (Tauri and the browser layers) has
 * no 'unsafe-eval', and zod's eval probe is reported as a CSP violation even though zod catches
 * it. main.tsx imports this first, before any schema is built or parsed.
 */
import { config } from "zod";

config({ jitless: true });
