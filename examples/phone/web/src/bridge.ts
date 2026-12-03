import { createBridge, type BridgeContract } from '@sveltefx/fivem-bridge';

export interface Contact {
	id: string;
	name: string;
	number: string;
}

export interface Message {
	/** Negative while the message is being sent (optimistic). */
	id: number;
	contact: string;
	/** `'me'` or the contact id. */
	from: string;
	text: string;
	time: number;
}

export interface Transaction {
	/** Negative while the transfer is being processed (optimistic). */
	id: number;
	label: string;
	amount: number;
	time: number;
}

export interface Account {
	balance: number;
	number: string;
	history: Transaction[];
}

/** Everything client.lua and this page exchange. */
export interface Contract extends BridgeContract {
	events: {
		'messages:new': Message;
		'router:navigate': string;
	};
	callbacks: {
		'contacts:list': { request: undefined; response: Contact[] };
		'messages:list': { request: { contact: string }; response: Message[] };
		'messages:send': { request: { contact: string; text: string }; response: Message };
		'bank:account': { request: undefined; response: Account };
		'bank:transfer': {
			request: { to: string; amount: number };
			response: { balance: number; transaction: Transaction };
		};
	};
}

export const bridge = createBridge<Contract>({ inspect: import.meta.env.DEV });

/** Lua encodes an empty table as `{}`: lists from Lua go through this. */
export const list = <T>(value: T[] | Record<string, never> | undefined): T[] =>
	Array.isArray(value) ? value : [];

/**
 * Outside FiveM (vite dev server), answers like client.lua so the page can be developed in a
 * browser. Call it after mounting: messages emitted before a component listens are not replayed.
 */
export function startBrowserMocks() {
	if (bridge.inNui) return;
	const contacts: Contact[] = [
		{ id: 'alex', name: 'Alex', number: '555-0101' },
		{ id: 'sam', name: 'Sam', number: '555-0102' },
		{ id: 'jordan', name: 'Jordan', number: '555-0103' }
	];
	const replies = ['On my way.', 'Sounds good!', 'Call you later.', 'Where are you?'];
	const threads: Record<string, Message[]> = {};
	let next_id = 1;
	let balance = 2500;
	const history: Transaction[] = [];

	const add_message = (contact: string, from: string, text: string) => {
		const message = { id: next_id++, contact, from, text, time: Date.now() };
		(threads[contact] ??= []).push(message);
		return message;
	};
	const find = (field: 'id' | 'number', value: string) => contacts.find((c) => c[field] === value);
	add_message('alex', 'alex', 'Meet at the pier at 8?');

	bridge.mock.callback('contacts:list', () => contacts);
	bridge.mock.callback('messages:list', ({ contact }) => {
		if (!find('id', contact)) throw new Error('unknown contact');
		return structuredClone(threads[contact] ?? []);
	});
	bridge.mock.callback('messages:send', async ({ contact, text }) => {
		await new Promise((resolve) => setTimeout(resolve, 400));
		const who = find('id', contact);
		if (!who) throw new Error('unknown contact');
		const trimmed = text.trim();
		if (trimmed === '') throw new Error('empty message');
		if (trimmed.length > 500) throw new Error('message too long (500 characters at most)');
		const message = add_message(who.id, 'me', trimmed);
		setTimeout(() => {
			const reply = replies[Math.floor(Math.random() * replies.length)];
			bridge.mock.emit('messages:new', add_message(who.id, who.id, reply));
		}, 1500);
		return message;
	});
	bridge.mock.callback('bank:account', () => ({
		balance,
		number: 'SFX-0042',
		history: structuredClone(history)
	}));
	bridge.mock.callback('bank:transfer', async ({ to, amount }) => {
		await new Promise((resolve) => setTimeout(resolve, 600));
		const who = find('number', to);
		if (!who) throw new Error(`no account for ${to}`);
		if (!Number.isInteger(amount) || amount < 1) {
			throw new Error('the amount must be a whole number above 0');
		}
		if (amount > balance) throw new Error(`not enough money (${balance}$ available)`);
		balance -= amount;
		const transaction = {
			id: next_id++,
			label: `Transfer to ${who.name}`,
			amount: -amount,
			time: Date.now()
		};
		history.unshift(transaction);
		return { balance, transaction };
	});

	bridge.mock.emit('sfx:visible', true);
}
