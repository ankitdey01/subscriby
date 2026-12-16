import { ping } from './ping.ts';
import { subscribe, unsubscribe, subscriptions } from './subscriptions.ts';

export const commands = [ping, subscribe, unsubscribe, subscriptions];
