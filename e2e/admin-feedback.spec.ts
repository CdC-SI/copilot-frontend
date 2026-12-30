import {expect, test} from './support/mock-backend';
import {AdminPage} from './support/admin-page';
import {aUser} from '../src/testing/fixtures';
import {Role} from '../src/app/shared/model/user';
import type {FeedbackNewCounts, IMessageFeedback, ISourceFeedback} from '../src/app/shared/model/feedback';

/**
 * Administration des feedbacks : une vue par type avec son nombre d'avis à traiter, liste des avis à traiter, panneau
 * de détail pour enchaîner (précédent / suivant, « Marquer traité ») et changement de statut en lot.
 */
const answer = (feedback: Partial<IMessageFeedback>): IMessageFeedback => ({
	id: 1,
	userUuid: 'u1',
	conversationUuid: 'c1',
	messageUuid: 'm1',
	score: -1,
	timestamp: new Date().toISOString(),
	status: 'NEW',
	feedbackType: 'ANSWER',
	category: 'INCOMPLETE_ANSWER',
	answer: 'L’âge de référence est de 65 ans.',
	...feedback
});

const source = (feedback: Partial<ISourceFeedback>): ISourceFeedback => ({
	id: 11,
	userUuid: 'u1',
	conversationUuid: 'c1',
	messageUuid: 'm1',
	documentId: 'doc-1',
	feedbackType: 'NEGATIVE',
	timestamp: new Date().toISOString(),
	status: 'NEW',
	category: 'WRONG_SOURCE',
	documentTitle: 'directive-avs.pdf',
	...feedback
});

test.describe('Administration des feedbacks', () => {
	test.beforeEach(async ({backend}) => {
		backend.user = aUser({roles: [Role.USER, Role.ADMIN]});
		const counts: FeedbackNewCounts = {answers: 2, passages: 0, translations: 0, sources: 2, total: 4};
		await backend.on('GET', '/feedback/new-count', () => ({json: counts}));
		await backend.on('GET', '/feedback/messages', request => ({
			json:
				new URL(request.url()).searchParams.get('type') === 'TRANSLATION'
					? []
					: [
							answer({id: 1, question: 'Âge de la retraite ?', comment: 'Il manque la LPP'}),
							answer({id: 2, question: 'Montant de la rente ?', timestamp: new Date(Date.now() - 3_600_000).toISOString()}),
							answer({id: 3, question: 'Déjà traité', status: 'TREATED', score: 1, category: undefined})
						]
		}));
		await backend.on('GET', '/feedback/sources', () => ({
			json: [source({id: 11}), source({id: 12, documentId: 'doc-2', documentTitle: 'memento-lpp.pdf'})]
		}));
	});

	test('enchaîne le traitement des feedbacks à traiter depuis le détail', async ({page, backend}) => {
		const admin = new AdminPage(page);
		await admin.open();
		const panel = await admin.openPanel('Feedback');

		await expect(panel.getByRole('radio', {name: /Réponses/})).toContainText('2');
		await expect(panel.getByRole('row')).toHaveCount(3);

		await panel.getByRole('cell', {name: 'Âge de la retraite ?'}).click();
		const detail = page.locator('zco-feedback-detail');
		await expect(detail).toContainText('1 / 2');
		await expect(detail).toContainText('Il manque la LPP');

		await detail.getByRole('button', {name: 'Feedback suivant'}).click();
		await expect(detail).toContainText('2 / 2');
		await expect(detail).toContainText('Montant de la rente ?');

		await detail.getByRole('button', {name: 'Marquer traité'}).click();

		await expect(detail).toContainText('1 / 1');
		await expect(detail).toContainText('Âge de la retraite ?');
		await expect(panel.getByRole('row')).toHaveCount(2);
		expect(backend.requestsTo('PATCH', '/feedback/messages/status').map(request => request.body)).toEqual([{ids: [2], status: 'TREATED'}]);
	});

	test('marque traités plusieurs feedbacks de source en lot', async ({page, backend}) => {
		const admin = new AdminPage(page);
		await admin.open();
		const panel = await admin.openPanel('Feedback');

		await panel.getByRole('radio', {name: /Sources/}).click();
		await panel.getByRole('checkbox', {name: 'Sélectionner la page'}).check();
		const bulk = panel.getByRole('toolbar', {name: 'Actions sur la sélection'});
		await expect(bulk).toContainText('2 sélectionné(s)');
		await bulk.getByRole('button', {name: 'Marquer traité'}).click();

		await expect(panel.getByRole('cell', {name: 'Aucun feedback pour ces filtres.'})).toBeVisible();
		expect(backend.requestsTo('PATCH', '/feedback/sources/status').map(request => request.body)).toEqual([{ids: [11, 12], status: 'TREATED'}]);
	});
});
