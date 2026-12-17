/*
 * Who is making this request (update 50). Lets shared code (e.g. the email signature in ghl.js) know the
 * signed-in user without passing it through every function. Automatic work (cron, customer links) has no user.
 */
import { AsyncLocalStorage } from "node:async_hooks";
export const requestContext = new AsyncLocalStorage();
export const currentUser = () => requestContext.getStore()?.user || null;
