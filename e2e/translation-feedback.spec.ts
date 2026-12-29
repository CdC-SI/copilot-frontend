import {Locator, Page} from '@playwright/test';
import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {requestBody} from './support/mock-rest';
import {AdminPage} from './support/admin-page';
import {aChatTitle, aHistoryMessage, aUser} from '../src/testing/fixtures';
import {Role} from '../src/app/shared/model/user';
import type {Conversation} from '../src/app/shared/model/chat-history';
import type {IFeedbackStats, IMessageFeedback} from '../src/app/shared/model/feedback';

/**
 * Feedback par passage et feedback de traduction. Sur une réponse, la fenêtre 👍/👎 peut viser un passage surligné
 * (`type=answer`). Sur une réponse qui porte `translations` (zia-translation), les pouces notent la traduction
 * (`type=translation`) : 👍 ouvre la même fenêtre, 👎 le mode correction (une erreur par passage surligné).
 *
 * Démo pour l'équipe : `DEMO=1 npm run e2e -- --grep "démo" --headed`. La conversation s'ouvre puis le test se met en
 * pause (inspecteur Playwright) : le navigateur reste utilisable, chaque correction reçue est écrite dans le terminal.
 */
const DEMO = !!process.env['DEMO'];
const TITLE = 'Traduction Hilflosenentschädigung';
const SOURCE = 'Die Hilflosenentschädigung wird ab dem 1. März ausgerichtet. Sie wird monatlich ausbezahlt.';
// Erreurs volontaires : terme (allocation pour impotent) et date (mars).
const TRANSLATION = 'L’indemnité d’impuissance est versée dès le 1er mai. Elle est versée chaque mois.';

function translationConversation(): Conversation {
	const message = (messageId: string, role: string, text: string) => aHistoryMessage({messageId, conversationId: 'c1', role, message: text});
	return {
		conversationId: 'c1',
		messages: [
			message('q1', 'USER', `Traduis en français : ${SOURCE}`),
			{
				...message('a1', 'LLM', `Voici la traduction :\n\n${TRANSLATION}`),
				translations: [
					{
						sourceText: SOURCE,
						translatedText: TRANSLATION,
						metadata: {model: 'demo-model', promptName: 'translate', promptVersion: '1', sourceLanguage: 'Allemand', targetLanguage: 'fr'}
					}
				]
			},
			message('q2', 'USER', 'Quel est l’âge de la retraite ?'),
			message('a2', 'LLM', 'L’âge de référence est de 65 ans.')
		],
		attachments: []
	};
}

/** Surligne `text` dans la réponse à la souris (glisser du premier au dernier caractère). */
/**
 * Sélectionne `text` dans la réponse comme à la souris, puis relâche le bouton (l'application lit la sélection au
 * `mouseup`). La sélection est posée directement : un glisser réel échoue quand la fenêtre qui se ferme décale encore
 * le texte pendant le geste.
 */
async function highlight(page: Page, answer: Locator, text: string): Promise<void> {
	await answer.locator('markdown').evaluate((element, wanted) => {
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
			const index = node.data.indexOf(wanted);
			if (index < 0) continue;
			const range = document.createRange();
			range.setStart(node, index);
			range.setEnd(node, index + wanted.length);
			const selection = document.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			node.parentElement?.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
			return;
		}
		throw new Error(`Texte introuvable : ${wanted}`);
	}, text);
}

test.describe('Feedback sur une traduction et sur un passage', () => {
	let chat: ChatPage;

	test.beforeEach(async ({page, backend}) => {
		backend.titles = [aChatTitle({conversationId: 'c1', title: TITLE, timestamp: new Date()})];
		backend.conversations.set('c1', translationConversation());
		await backend.on('POST', '/conversations/feedbacks', request => {
			if (DEMO) console.info(`Feedback reçu (${new URL(request.url()).search}) :\n${JSON.stringify(requestBody(request), null, 2)}`);
			return {status: 204};
		});
		chat = new ChatPage(page);
		await chat.open();
		await chat.openConversation(TITLE);
		await expect(chat.answers).toHaveCount(2);
	});

	test('démo pour l’équipe', async ({page}) => {
		test.skip(!DEMO, 'DEMO=1 seulement');
		test.setTimeout(0);
		await page.pause();
	});

	test('les pouces notent la traduction sur la réponse traduite, la réponse ailleurs', async () => {
		await expect(chat.answers.nth(0).getByRole('button', {name: 'Bonne traduction'})).toBeVisible();
		await expect(chat.answers.nth(0).getByRole('button', {name: 'Signaler une erreur de traduction'})).toBeVisible();
		await expect(chat.answers.nth(1).getByRole('button', {name: 'Bonne réponse'})).toBeVisible();
		await expect(chat.answers.nth(1).getByRole('button', {name: 'Mauvaise réponse'})).toBeVisible();
		await expect(chat.answers.nth(0).getByRole('button', {name: 'Noter la traduction'})).toHaveCount(0);
	});

	test('👎 : deux erreurs signalées à la suite, chacune avec sa phrase', async ({page, backend}) => {
		const answer = chat.answers.nth(0);
		await answer.getByRole('button', {name: 'Signaler une erreur de traduction'}).click();
		await expect(answer.getByRole('status')).toHaveText('Surlignez le texte à corriger dans la traduction.');

		await highlight(page, answer, 'indemnité d’impuissance');
		const box = answer.getByRole('dialog', {name: /Corriger/});
		await expect(box).toContainText('indemnité d’impuissance');
		await expect(box.getByRole('button', {name: 'Valider'})).toBeDisabled();
		await box.getByLabel('Type d’erreur').selectOption({label: 'Terme incorrect'});
		await box.getByLabel('Correction').fill('allocation pour impotent');
		await box.getByLabel('Commentaire').fill('Terme officiel de la LAVS');
		await box.getByRole('button', {name: 'Valider'}).click();
		await expect(chat.notifications).toContainText('Correction envoyée');
		await expect(box).toHaveCount(0);
		// La notification couvre le haut de la réponse, où l'on va surligner.
		await chat.notifications.getByRole('button', {name: 'Fermer la notification'}).click();
		await expect(chat.notifications).not.toContainText('Correction envoyée');

		await highlight(page, answer, '1er mai');
		await box.getByLabel('Type d’erreur').selectOption({label: 'Nombre, date ou nom modifié'});
		await box.getByLabel('Correction').fill('1er mars');
		await box.getByRole('button', {name: 'Valider'}).click();

		await expect(answer.getByRole('listitem')).toHaveText([
			/indemnité d’impuissance\s*→\s*allocation pour impotent\s*\(Terme incorrect\)/,
			/1er mai\s*→\s*1er mars/
		]);
		const requests = backend.requestsTo('POST', '/conversations/feedbacks');
		expect(requests.map(request => request.query)).toEqual([{type: 'translation'}, {type: 'translation'}]);
		expect(requests[0].body).toEqual({
			conversationId: 'c1',
			messageId: 'a1',
			translationIndex: 0,
			isPositive: false,
			errorType: 'TERMINOLOGY',
			segment: 'indemnité d’impuissance',
			segmentOffset: 2,
			correction: 'allocation pour impotent',
			comment: 'Terme officiel de la LAVS',
			sentence: 'L’indemnité d’impuissance est versée dès le 1er mai.'
		});
		expect(requests[1].body).toEqual(expect.objectContaining({errorType: 'NUMBERS_NAMES', segment: '1er mai', correction: '1er mars'}));

		await answer.getByRole('button', {name: 'Terminer la correction'}).click();
		await expect(answer.getByRole('status')).toHaveCount(0);
		await expect(answer.getByRole('button', {name: 'Signaler une erreur de traduction'})).toBeVisible();
	});

	test('👎 : ignore un passage hors de la traduction et ferme la fenêtre sur Échap sans rien envoyer', async ({page, backend}) => {
		const answer = chat.answers.nth(0);
		await answer.getByRole('button', {name: 'Signaler une erreur de traduction'}).click();

		await highlight(page, answer, 'Voici la traduction');
		await expect(answer.getByRole('status')).toHaveText('Seule la traduction peut être notée.');
		await expect(answer.getByRole('dialog')).toHaveCount(0);

		await highlight(page, answer, '1er mai');
		const box = answer.getByRole('dialog', {name: /Corriger/});
		await expect(box.getByLabel('Type d’erreur')).toBeFocused();
		await page.keyboard.press('Escape');

		await expect(box).toHaveCount(0);
		expect(backend.requestsTo('POST', '/conversations/feedbacks')).toEqual([]);
	});

	test('👎 au clavier : passage saisi, correction envoyée, focus rendu à la saisie', async ({page, backend}) => {
		const answer = chat.answers.nth(0);
		await answer.getByRole('button', {name: 'Signaler une erreur de traduction'}).focus();
		await page.keyboard.press('Enter');
		const passage = answer.getByLabel('Ou saisissez le passage :');
		await expect(passage).toBeFocused();

		await page.keyboard.type('Voici la traduction');
		await page.keyboard.press('Enter');
		await expect(answer.getByRole('status')).toHaveText('Passage introuvable : recopiez-le tel qu’il est affiché.');

		await passage.fill('1er mai');
		await page.keyboard.press('Enter');
		const box = answer.getByRole('dialog', {name: /Corriger/});
		await expect(box.getByLabel('Type d’erreur')).toBeFocused();
		await box.getByLabel('Type d’erreur').selectOption({label: 'Nombre, date ou nom modifié'});
		await box.getByLabel('Correction').fill('1er mars');
		await box.getByLabel('Correction').press('Enter');

		await expect(box).toHaveCount(0);
		await expect(passage).toBeFocused();
		const [request] = backend.requestsTo('POST', '/conversations/feedbacks');
		expect(request.body).toEqual(expect.objectContaining({errorType: 'NUMBERS_NAMES', segment: '1er mai', correction: '1er mars'}));
	});

	test('👍 sur la traduction : commentaire sur un passage choisi dans la traduction', async ({page, backend}) => {
		const answer = chat.answers.nth(0);
		await answer.getByRole('button', {name: 'Bonne traduction'}).click();
		const dialog = page.getByRole('dialog', {name: 'En quoi cette traduction vous a-t-elle été utile ?'});
		await dialog.getByRole('button', {name: 'Sélectionner un passage'}).click();
		await expect(dialog).toHaveCount(0);
		await expect(answer.getByRole('status')).toHaveText('Surlignez le passage concerné dans la traduction.');

		await highlight(page, answer, 'chaque mois');
		await expect(dialog.locator('q')).toHaveText('chaque mois');
		await dialog.getByPlaceholder('Ajoutez un commentaire...').fill('Tournure naturelle');
		await dialog.getByRole('button', {name: 'Envoyer'}).click();

		await expect(chat.notifications).toContainText('Merci pour votre retour !');
		const [request] = backend.requestsTo('POST', '/conversations/feedbacks');
		expect(request.query).toEqual({type: 'translation'});
		expect(request.body).toEqual({
			conversationId: 'c1',
			messageId: 'a1',
			translationIndex: 0,
			isPositive: true,
			comment: 'Tournure naturelle',
			segment: 'chaque mois',
			segmentOffset: 16,
			sentence: 'Elle est versée chaque mois.'
		});
	});

	test('👎 sur une réponse : le passage choisi part avec l’avis ; Échap revient sans passage', async ({page, backend}) => {
		const answer = chat.answers.nth(1);
		await answer.getByRole('button', {name: 'Mauvaise réponse'}).click();
		const dialog = page.getByRole('dialog', {name: 'Pourquoi cette réponse n’est-elle pas satisfaisante ?'});

		await dialog.getByRole('button', {name: 'Sélectionner un passage'}).click();
		await expect(answer.getByRole('status')).toHaveText(/Surlignez le passage concerné dans la réponse/);
		await page.keyboard.press('Escape');
		await expect(dialog.getByRole('button', {name: 'Sélectionner un passage'})).toBeVisible();

		await dialog.getByRole('button', {name: 'Sélectionner un passage'}).click();
		await expect(answer.getByRole('status')).toBeVisible();
		await expect(dialog).toBeHidden();
		await highlight(page, answer, '65 ans');
		await expect(dialog.locator('q')).toHaveText('65 ans');
		await dialog.getByRole('button', {name: 'Envoyer'}).click();

		await expect(chat.notifications).toContainText('Merci pour votre retour !');
		const [request] = backend.requestsTo('POST', '/conversations/feedbacks');
		expect(request.query).toEqual({type: 'answer'});
		expect(request.body).toEqual(
			expect.objectContaining({
				conversationId: 'c1',
				messageId: 'a2',
				isPositive: false,
				category: 'WRONG_ANSWER',
				segment: '65 ans',
				segmentOffset: 26,
				sentence: 'L’âge de référence est de 65 ans.'
			})
		);
	});
});

test.describe('Feedbacks de traduction dans l’administration', () => {
	test('la bascule Traductions recharge la page avec le type et montre passage et correction', async ({page, backend}) => {
		backend.user = aUser({roles: [Role.USER, Role.ADMIN]});
		const empty: IFeedbackStats = {total: 0, positive: 0, negative: 0, positiveRate: 0, perDay: [], byDocument: [], byStatus: []};
		await backend.on('GET', '/feedback/stats', () => ({json: empty}));
		const translationError: IMessageFeedback = {
			id: 21,
			userUuid: 'u1',
			conversationUuid: 'c1',
			messageUuid: 'a1',
			score: -1,
			timestamp: '2026-01-15T10:00:00',
			status: 'NEW',
			feedbackType: 'TRANSLATION',
			errorType: 'TERMINOLOGY',
			segment: 'impuissance',
			correction: 'impotent',
			question: SOURCE,
			answer: TRANSLATION
		};
		await backend.on('GET', '/feedback/messages', request => ({
			json: new URL(request.url()).searchParams.get('type') === 'TRANSLATION' ? [translationError] : []
		}));
		const admin = new AdminPage(page);
		await admin.open();
		const panel = await admin.openPanel('Feedback');

		await panel.getByRole('radio', {name: 'Traductions'}).click();

		await expect(panel.getByRole('row').filter({hasText: 'impuissance'})).toContainText('impotent');
		await expect(panel.getByRole('row').filter({hasText: 'impuissance'})).toContainText('Terme incorrect');
		expect(backend.requestsTo('GET', '/feedback/stats').map(request => request.query['type'])).toContain('TRANSLATION');
	});
});
