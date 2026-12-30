import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import type {BackgroundTask} from '../src/app/shared/model/task';
import {streamEvents as ev} from '../src/testing/stream-events';

const aTask = (task: Partial<BackgroundTask>): BackgroundTask => ({
	id: 't1',
	type: 'test',
	title: 'Résumé du dossier',
	status: 'SUCCEEDED',
	createdAt: '2026-12-11T08:00:00Z',
	finishedAt: '2026-12-11T08:05:00Z',
	seen: false,
	...task
});

/**
 * « Mes tâches » (F8) : pastille des tâches terminées non vues (lue au démarrage), suivi seulement après le lancement
 * d'une tâche par l'assistant, notification de fin, panneau (vu, relance).
 */
test('Mes tâches : notification de fin, pastille, liste et relance', async ({page, backend}) => {
	backend.tasks = [aTask({id: 't1'})];
	backend.reply(ev.start(), ev.toolCall('c1', 'translate_file'), ev.toolResult('c1', 'translate_file'), ev.text('Traduction lancée.'), ev.done());
	await page.clock.install();
	const chat = new ChatPage(page);
	await chat.open();

	const bell = page.getByRole('button', {name: 'Mes tâches (1 nouvelle(s))'});
	await expect(bell).toBeVisible();
	await expect(page.getByText('Tâche terminée : Résumé du dossier')).toHaveCount(0);
	await page.clock.fastForward(60_000);
	// Démarrage : tâches non vues (pastille) et tâches actives (aucune : pas de suivi).
	expect(backend.requestsTo('GET', '/tasks')).toHaveLength(2);

	backend.tasks.push(aTask({id: 't2', title: 'Traduction', status: 'RUNNING', finishedAt: undefined}));
	await chat.ask('Traduis le contrat en allemand');
	await expect(chat.answers.last()).toContainText('Traduction lancée.');
	backend.tasks[1] = {...backend.tasks[1], status: 'FAILED', error: 'Fichier illisible.', finishedAt: '2026-12-11T08:06:00Z'};
	await page.clock.fastForward(15_000);
	await expect(page.getByText('Tâche en échec : Traduction')).toBeVisible();
	await expect(page.getByRole('button', {name: 'Mes tâches (2 nouvelle(s))'})).toBeVisible();
	await page.clock.fastForward(60_000);
	expect(backend.requestsTo('GET', '/tasks')).toHaveLength(3);

	await page.getByRole('button', {name: /^Mes tâches/}).click();
	const panel = page.getByRole('menu');
	await expect(panel.getByRole('heading', {name: 'Mes tâches'})).toBeVisible();
	await expect(panel.getByRole('listitem')).toHaveCount(2);
	await expect(panel.getByText('Fichier illisible.')).toBeVisible();
	await expect.poll(() => backend.requestsTo('POST', /^\/tasks\/t[12]\/seen$/).length).toBe(2);

	await panel.getByRole('menuitem', {name: 'Relancer la tâche'}).click();
	await expect(panel.getByText(/En attente/)).toBeVisible();
	expect(backend.requestsTo('POST', '/tasks/t2/retry')).toHaveLength(1);

	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', {name: 'Mes tâches', exact: true})).toBeVisible();
});

/** Traduction d'une pièce jointe (F7) : le fichier traduit se télécharge depuis « Mes tâches ». */
test('Mes tâches : téléchargement du fichier traduit', async ({page, backend}) => {
	const translation = aTask({id: 't5', type: 'translation', title: 'Traduction de contrat.pdf', conversationId: 'c1', seen: true});
	backend.tasks = [translation];
	await backend.on('GET', '/tasks/t5', () => ({json: {...translation, result: {attachmentId: 42, filename: 'contrat_de.pdf'}}}));
	await backend.on('GET', '/conversations/c1/attachments/42', () => ({body: Buffer.from('traduit'), contentType: 'application/pdf'}));
	await new ChatPage(page).open();

	await page.getByRole('button', {name: 'Mes tâches', exact: true}).click();
	const downloading = page.waitForEvent('download');
	await page.getByRole('menuitem', {name: 'Télécharger le fichier traduit'}).click();

	expect((await downloading).suggestedFilename()).toBe('contrat_de.pdf');
});
