import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import type {BackgroundTask} from '../src/app/shared/model/task';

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

/** « Mes tâches » (F8) : pastille des tâches terminées non vues, notification de fin, panneau (vu, relance). */
test('Mes tâches : notification de fin, pastille, liste et relance', async ({page, backend}) => {
	backend.tasks = [aTask({id: 't1'}), aTask({id: 't2', title: 'Traduction', status: 'RUNNING', finishedAt: undefined})];
	await page.clock.install();
	await new ChatPage(page).open();

	const bell = page.getByRole('button', {name: 'Mes tâches (1 nouvelle(s))'});
	await expect(bell).toBeVisible();
	await expect(page.getByText('Tâche terminée : Résumé du dossier')).toHaveCount(0);

	backend.tasks[1] = {...backend.tasks[1], status: 'FAILED', error: 'Fichier illisible.', finishedAt: '2026-12-11T08:06:00Z'};
	await page.clock.fastForward(15_000);
	await expect(page.getByText('Tâche en échec : Traduction')).toBeVisible();
	await expect(page.getByRole('button', {name: 'Mes tâches (2 nouvelle(s))'})).toBeVisible();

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
