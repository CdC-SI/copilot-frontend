import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {aChatTitle, aConversation} from '../src/testing/fixtures';
import {ChatStreamEvent} from '../src/app/shared/model/chat-stream-event';
import {streamEvents as ev} from '../src/testing/stream-events';

/** Événements numérotés à partir de `first`, comme ceux du backend (T6). */
const numbered = (first: number, ...events: ChatStreamEvent[]): ChatStreamEvent[] => events.map((event, i) => ({...event, id: String(first + i)}));

test.describe('Reprise d’une génération en cours (T6)', () => {
	test('reprend le flux coupé avant la fin de la réponse, après le dernier événement reçu', async ({page, backend}) => {
		backend.reply(...numbered(0, ev.start('g1'), ev.text('L’âge de référence ')));
		backend.generations.set('g1', numbered(0, ev.start('g1'), ev.text('L’âge de référence '), ev.text('est de 65 ans.'), ev.done('g1')));
		const chat = new ChatPage(page);
		await chat.open();

		await chat.ask('Quel est l’âge de la retraite ?');

		await expect(chat.answers.last()).toHaveText(/L’âge de référence est de 65 ans\./);
		expect(backend.resumeRequests).toEqual([{conversationId: backend.chatRequests[0].conversationId, generationId: 'g1', lastEventId: '1'}]);
		await expect(chat.answers.last().getByText('Réponse interrompue')).toHaveCount(0);
		await expect(chat.composer).toBeEnabled();
	});

	test('suit la génération toujours en cours d’une conversation ouverte depuis l’historique', async ({page, backend}) => {
		backend.titles = [aChatTitle({conversationId: 'c1', title: 'Rente de vieillesse', timestamp: new Date()})];
		backend.conversations.set('c1', {...aConversation('c1'), generation: {messageId: 'g2', query: 'Et pour les femmes ?'}});
		backend.generations.set('g2', numbered(0, ev.start('g2', 'c1'), ev.text('Également 65 ans.'), ev.done('g2')));
		const chat = new ChatPage(page);
		await chat.open();

		await chat.openConversation('Rente de vieillesse');

		await expect(chat.questions).toHaveText(['Quel est l’âge de la retraite ?', 'Et pour les femmes ?']);
		await expect(chat.answers.last()).toHaveText(/Également 65 ans\./);
		expect(backend.resumeRequests).toEqual([{conversationId: 'c1', generationId: 'g2'}]);
	});
});
