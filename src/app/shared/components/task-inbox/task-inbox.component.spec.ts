import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, Subject, delay, of, throwError} from 'rxjs';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../../../testing/angular';
import {provideTestIcons} from '../../../../testing/shared-components';
import {BackgroundTask} from '../../model/task';
import {ConversationService} from '../../services/conversation.service';
import {TaskService} from '../../services/task.service';
import * as fileDownload from '../../utils/file-download.utils';
import {TASKS_POLL_INTERVAL_MS, TASKS_POLL_TTL_MS, TaskInboxComponent} from './task-inbox.component';

const aTask = (task: Partial<BackgroundTask> = {}): BackgroundTask => ({
	id: 't1',
	type: 'test',
	title: 'Résumé du dossier',
	status: 'SUCCEEDED',
	createdAt: '2026-12-11T08:00:00Z',
	finishedAt: '2026-12-11T08:05:00Z',
	seen: false,
	...task
});

describe('TaskInboxComponent', () => {
	let fixture: ComponentFixture<TaskInboxComponent>;
	let notif: NotificationMock;
	let unseen: BackgroundTask[] | Error;
	/** Liste complète (list), lue par le panneau et pendant le suivi d'un lancement. */
	let all: BackgroundTask[] | Error;
	/** Liste lue au démarrage, pour reprendre le suivi des tâches en attente ou en cours (aucune par défaut). */
	let active: BackgroundTask[];
	let tasks: {
		unseen: jest.Mock;
		list: jest.Mock;
		get: jest.Mock;
		cancel: jest.Mock;
		retry: jest.Mock;
		markSeen: jest.Mock;
		launches: jest.Mock;
		launched: jest.Mock;
		finished: jest.Mock;
	};
	let conversations: {downloadAttachment: jest.Mock};

	const el = (): HTMLElement => fixture.nativeElement;
	const trigger = (): HTMLButtonElement => el().querySelector('.task-inbox-trigger');
	const badge = (): HTMLElement => el().querySelector('.mat-badge');
	const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.task-inbox-item'));
	/**
	 * Crée le composant : lecture unique des tâches non vues et des tâches actives au démarrage ; les appels de `list`
	 * comptés ensuite sont ceux du panneau et du suivi.
	 */
	const create = (): void => {
		tasks.list.mockReturnValueOnce(of(active));
		fixture = TestBed.createComponent(TaskInboxComponent);
		fixture.detectChanges();
		tasks.list.mockClear();
	};
	const poll = (ms = TASKS_POLL_INTERVAL_MS): void => {
		jest.advanceTimersByTime(ms);
		fixture.detectChanges();
	};
	const launch = (): void => tasks.launched();
	/** Ouvre le panneau (crée le composant au besoin). */
	const openPanel = (): void => {
		if (!fixture) create();
		trigger().click();
		fixture.detectChanges();
	};

	beforeEach(() => {
		jest.useFakeTimers();
		notif = notificationMock();
		unseen = [];
		active = [];
		all = [aTask(), aTask({id: 't2', title: 'Traduction', status: 'FAILED', error: 'Fichier illisible.'}), aTask({id: 't3', status: 'RUNNING'})];
		const launches = new Subject<void>();
		tasks = {
			unseen: jest.fn(() => (unseen instanceof Error ? throwError(() => unseen) : of(unseen))),
			list: jest.fn(() => (all instanceof Error ? throwError(() => all) : of(all))),
			get: jest.fn((id: string) => of(aTask({id}))),
			cancel: jest.fn((id: string) => of(aTask({id, status: 'CANCELLED'}))),
			retry: jest.fn((id: string) => of(aTask({id, title: 'Traduction', status: 'QUEUED'}))),
			markSeen: jest.fn(() => of(undefined)),
			launches: jest.fn(() => launches),
			launched: jest.fn(() => launches.next()),
			finished: jest.fn()
		};
		conversations = {downloadAttachment: jest.fn(() => of(new Blob(['traduit'])))};
		TestBed.configureTestingModule({
			imports: [TaskInboxComponent],
			providers: [
				provideTranslateService(),
				provideTestIcons(),
				provideNotificationMock(notif),
				{provide: TaskService, useValue: tasks},
				{provide: ConversationService, useValue: conversations}
			]
		});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
		fixture.destroy();
		fixture = undefined;
		jest.useRealTimers();
	});

	it('signale les tâches terminées non vues par une pastille au démarrage, sans les notifier ni interroger ensuite', () => {
		unseen = [aTask(), aTask({id: 't2', status: 'FAILED'})];
		create();

		expect(badge().classList).not.toContain('mat-badge-hidden');
		expect(el().querySelector('.mat-badge-content').textContent).toBe('2');
		expect(trigger().getAttribute('aria-label')).toBe('tasks.open.unseen');
		expect(notif.success).not.toHaveBeenCalled();
		expect(notif.error).not.toHaveBeenCalled();
		poll(TASKS_POLL_TTL_MS);
		expect(tasks.unseen).toHaveBeenCalledTimes(1);
	});

	it('reprend au démarrage le suivi des tâches en attente ou en cours (page rechargée)', () => {
		active = [aTask({status: 'RUNNING', finishedAt: undefined})];
		create();
		expect(tasks.launched).toHaveBeenCalledTimes(1);

		all = [aTask()];
		poll();
		expect(tasks.finished).toHaveBeenCalledWith(expect.objectContaining({id: 't1', status: 'SUCCEEDED'}));
		expect(notif.success).toHaveBeenCalledTimes(1);
	});

	it('ne suit rien au démarrage sans tâche active, ni si la liste ne peut être lue', () => {
		active = [aTask()];
		create();
		fixture.destroy();
		tasks.list.mockReturnValueOnce(throwError(() => new Error('503')));
		fixture = TestBed.createComponent(TaskInboxComponent);
		fixture.detectChanges();

		expect(tasks.launched).not.toHaveBeenCalled();
	});

	it('suit la liste après un lancement jusqu’à ce qu’aucune tâche ne soit en attente ou en cours, puis s’arrête', () => {
		create();
		expect(badge().classList).toContain('mat-badge-hidden');
		expect(trigger().getAttribute('aria-label')).toBe('tasks.open');

		all = [aTask({id: 't1', status: 'RUNNING', finishedAt: undefined}), aTask({id: 't2', title: 'Traduction', status: 'QUEUED', finishedAt: undefined})];
		// Lancements répétés (flux rejoué) : un seul suivi.
		launch();
		launch();
		expect(tasks.list).not.toHaveBeenCalled();
		poll();
		expect(tasks.list).toHaveBeenCalledTimes(1);
		expect(tasks.list).toHaveBeenLastCalledWith(true);
		all = [aTask(), aTask({id: 't2', title: 'Traduction', status: 'RUNNING', finishedAt: undefined})];
		poll();
		all = [aTask(), aTask({id: 't2', title: 'Traduction', status: 'FAILED'})];
		poll();
		poll(TASKS_POLL_TTL_MS);

		expect(tasks.list).toHaveBeenCalledTimes(3);
		expect(tasks.unseen).toHaveBeenCalledTimes(1);
		expect(el().querySelector('.mat-badge-content').textContent).toBe('2');
		expect(notif.success).toHaveBeenCalledTimes(1);
		expect(notif.success).toHaveBeenCalledWith({message: 'tasks.notification.succeeded', messageParams: {title: 'Résumé du dossier'}});
		expect(notif.error).toHaveBeenCalledTimes(1);
		expect(notif.error).toHaveBeenCalledWith({message: 'tasks.notification.failed', messageParams: {title: 'Traduction'}});
		// Fin de chaque tâche suivie signalée aux pages (pièce jointe traduite ajoutée au chat).
		expect(tasks.finished.mock.calls.map(([task]) => [task.id, task.status])).toEqual([
			['t1', 'SUCCEEDED'],
			['t2', 'FAILED']
		]);
	});

	it('s’arrête quand la tâche suivie est annulée', () => {
		create();
		all = [aTask({status: 'RUNNING', finishedAt: undefined})];
		launch();
		poll();
		all = [aTask({status: 'CANCELLED', seen: true})];
		poll();
		poll(TASKS_POLL_TTL_MS);

		expect(tasks.list).toHaveBeenCalledTimes(2);
		expect(notif.success).not.toHaveBeenCalled();
		expect(notif.error).not.toHaveBeenCalled();
	});

	it('notifie à nouveau une tâche relancée qui se termine', () => {
		create();
		launch();
		all = [aTask()];
		poll();
		launch();
		all = [aTask({finishedAt: '2026-12-11T09:00:00Z'})];
		poll();

		expect(notif.success).toHaveBeenCalledTimes(2);
	});

	it('cesse d’interroger au-delà de la durée maximale, même sans fin de tâche', () => {
		create();
		all = [aTask({status: 'RUNNING', finishedAt: undefined})];
		launch();
		poll(TASKS_POLL_TTL_MS);
		const calls = tasks.list.mock.calls.length;
		poll(TASKS_POLL_TTL_MS);

		expect(calls).toBe(TASKS_POLL_TTL_MS / TASKS_POLL_INTERVAL_MS - 1);
		expect(tasks.list).toHaveBeenCalledTimes(calls);

		launch();
		poll();
		all = [aTask()];
		poll();
		poll();
		expect(tasks.list).toHaveBeenCalledTimes(calls + 2);
	});

	it('continue d’interroger après une erreur', () => {
		create();
		launch();
		all = new Error('503');
		poll();
		all = [aTask()];
		poll();

		expect(tasks.list).toHaveBeenCalledTimes(2);
		expect(el().querySelector('.mat-badge-content').textContent).toBe('1');
	});
	it('ne s’arrête pas sur une réponse antérieure à un nouveau lancement', () => {
		create();
		all = [aTask()];
		launch();
		tasks.list.mockReturnValueOnce(of([aTask()]).pipe(delay(10)));
		poll();
		launch();
		poll(10);
		poll();

		expect(tasks.list).toHaveBeenCalledTimes(2);
	});

	it('ignore la lecture du démarrage reçue après le chargement du panneau, et oublie les tâches vues ailleurs', () => {
		tasks.unseen.mockReturnValue(new Observable<BackgroundTask[]>(subscriber => void setTimeout(() => subscriber.next([aTask()]), 10)));
		all = [aTask({seen: true})];
		openPanel();
		poll(10);

		expect(badge().classList).toContain('mat-badge-hidden');
		expect(tasks.markSeen).not.toHaveBeenCalled();
	});

	it('retire de la pastille les tâches marquées vues depuis un autre onglet', () => {
		unseen = [aTask()];
		create();
		all = [aTask({seen: true})];
		openPanel();

		expect(badge().classList).toContain('mat-badge-hidden');
	});

	it('liste les tâches à l’ouverture et marque vues les tâches terminées', () => {
		unseen = [aTask(), aTask({id: 't2', status: 'FAILED'})];
		create();
		tasks.list.mockReturnValue(
			of([
				aTask(),
				aTask({id: 't2', title: 'Traduction', status: 'FAILED', error: 'Fichier illisible.'}),
				aTask({id: 't3', status: 'RUNNING'}),
				aTask({id: 't4', status: 'CANCELLED', seen: true})
			])
		);

		openPanel();

		expect(tasks.list).toHaveBeenCalledTimes(1);
		expect(tasks.markSeen.mock.calls).toEqual([['t1'], ['t2']]);
		expect(badge().classList).toContain('mat-badge-hidden');
		expect(items().map(item => item.querySelector('.task-inbox-item-title').textContent)).toEqual([
			'Résumé du dossier',
			'Traduction',
			'Résumé du dossier',
			'Résumé du dossier'
		]);
		expect(items()[0].querySelector('.task-inbox-item-meta').textContent).toContain('tasks.status.SUCCEEDED');
		expect(items()[1].querySelector('.task-inbox-item-error').textContent).toBe('Fichier illisible.');
		expect(items().map(item => item.querySelector('.task-inbox-action')?.getAttribute('aria-label') ?? null)).toEqual([
			null,
			'tasks.retry',
			'tasks.cancel',
			'tasks.retry'
		]);
		expect(items()[1].querySelector('.task-inbox-action').getAttribute('role')).toBe('menuitem');
	});

	it('marque vue, sans la notifier ensuite, une tâche terminée entre deux interrogations', () => {
		create();
		launch();

		openPanel();
		poll();

		expect(tasks.markSeen).toHaveBeenNthCalledWith(1, 't1');
		expect(notif.success).not.toHaveBeenCalled();
		// Fin signalée une seule fois aux pages, même si le panneau l'a vue avant le suivi.
		expect(tasks.finished.mock.calls.map(([task]) => task.id)).toEqual(['t1', 't2']);
	});

	it('recharge le panneau ouvert tant que des tâches restent non vues', () => {
		create();
		launch();
		tasks.list.mockReturnValue(throwError(() => new Error('503')));
		openPanel();
		tasks.list.mockReturnValue(of([aTask()]));
		poll();

		expect(tasks.list).toHaveBeenCalledTimes(3);
		expect(tasks.markSeen.mock.calls).toEqual([['t1']]);
		expect(items()).toHaveLength(1);
	});

	it('ignore une liste reçue après la fermeture du panneau', () => {
		tasks.list.mockReturnValue(new Observable<BackgroundTask[]>(subscriber => void setTimeout(() => subscriber.next([aTask()]), 10)));
		openPanel();
		document.querySelector<HTMLElement>('.cdk-overlay-backdrop').click();
		fixture.detectChanges();
		poll(10);

		expect(tasks.markSeen).not.toHaveBeenCalled();
	});

	it('recharge silencieusement le panneau ouvert, sans laisser un rechargement en cours écraser une action', () => {
		openPanel();
		launch();
		expect(tasks.list).toHaveBeenLastCalledWith(false);
		tasks.list
			.mockReturnValueOnce(of([aTask({id: 't9'})]))
			.mockReturnValue(new Observable<BackgroundTask[]>(subscriber => void setTimeout(() => subscriber.next([aTask({id: 't2', status: 'FAILED'})]), 10)));
		poll();
		expect(tasks.list).toHaveBeenLastCalledWith(true);

		items()[1].querySelector<HTMLButtonElement>('.task-inbox-action').click();
		poll(10);

		expect(items()[1].querySelector('.task-inbox-item-meta').textContent).toContain('tasks.status.QUEUED');
		expect(items()).toHaveLength(3);
	});

	it('associe chaque action au titre de sa tâche', () => {
		openPanel();

		const action = items()[1].querySelector('.task-inbox-action');
		expect(document.getElementById(action.getAttribute('aria-describedby')).textContent).toBe('Traduction');
	});

	it('ne marque rien comme vu si la liste ne peut être chargée', () => {
		unseen = [aTask()];
		create();
		tasks.list.mockReturnValue(throwError(() => new Error('503')));

		openPanel();

		expect(tasks.markSeen).not.toHaveBeenCalled();
		expect(el().querySelector('.mat-badge-content').textContent).toBe('1');
	});

	it('rafraîchit le panneau ouvert quand une tâche se termine, plus après sa fermeture', () => {
		tasks.list.mockReturnValue(of([aTask({status: 'RUNNING', finishedAt: undefined})]));
		openPanel();
		launch();
		expect(items()[0].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.cancel');

		tasks.list.mockReturnValue(of([aTask({status: 'FAILED'}), aTask({id: 't3', status: 'RUNNING', finishedAt: undefined})]));
		poll();

		expect(notif.error).toHaveBeenCalledTimes(1);
		expect(items()[0].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.retry');
		expect(tasks.markSeen.mock.calls).toEqual([['t1']]);
		expect(badge().classList).toContain('mat-badge-hidden');
		expect(tasks.list).toHaveBeenCalledTimes(3);

		document.querySelector<HTMLElement>('.cdk-overlay-backdrop').click();
		fixture.detectChanges();
		tasks.list.mockReturnValue(of([aTask({status: 'FAILED', seen: true}), aTask({id: 't3', status: 'SUCCEEDED'})]));
		poll();

		expect(tasks.list).toHaveBeenCalledTimes(4);
		expect(notif.success).toHaveBeenCalledTimes(1);
	});

	it('garde la liste affichée si son rafraîchissement échoue', () => {
		openPanel();
		launch();
		tasks.list.mockReturnValue(throwError(() => new Error('503')));
		poll();

		expect(items()).toHaveLength(3);
	});

	it('affiche le chargement puis « aucune tâche »', () => {
		const pending = new Observable<BackgroundTask[]>(subscriber => void setTimeout(() => subscriber.next([]), 10));
		tasks.list.mockReturnValue(pending);

		openPanel();
		expect(document.querySelector('.task-inbox-empty').textContent).toBe('tasks.loading');
		poll(10);

		expect(document.querySelector('.task-inbox-empty').textContent).toBe('tasks.empty');
	});

	it('affiche « aucune tâche » si la liste ne peut être chargée', () => {
		tasks.list.mockReturnValue(throwError(() => new Error('503')));

		openPanel();

		expect(document.querySelector('.task-inbox-empty').textContent).toBe('tasks.empty');
	});

	it('annule ou relance une tâche et affiche son nouvel état', () => {
		openPanel();

		items()[2].querySelector<HTMLButtonElement>('.task-inbox-action').click();
		fixture.detectChanges();
		items()[1].querySelector<HTMLButtonElement>('.task-inbox-action').click();
		fixture.detectChanges();

		expect(tasks.cancel).toHaveBeenCalledWith('t3');
		expect(tasks.retry).toHaveBeenCalledWith('t2');
		expect(tasks.launched).toHaveBeenCalledTimes(1);
		expect(items()[2].querySelector('.task-inbox-item-meta').textContent).toContain('tasks.status.CANCELLED');
		expect(items()[1].querySelector('.task-inbox-item-meta').textContent).toContain('tasks.status.QUEUED');
		expect(items()[1].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.cancel');
	});

	it('actualise la liste à la demande', () => {
		openPanel();
		tasks.list.mockReturnValue(of([aTask({id: 't9', seen: true})]));

		document.querySelector<HTMLButtonElement>('.task-inbox-refresh').click();
		fixture.detectChanges();

		expect(document.querySelector('.task-inbox-refresh').getAttribute('aria-label')).toBe('tasks.refresh');
		expect(tasks.list).toHaveBeenCalledTimes(2);
		expect(tasks.list).toHaveBeenLastCalledWith(false);
		expect(items()).toHaveLength(1);
	});

	it('recharge la liste si l’action est refusée', () => {
		tasks.cancel.mockReturnValue(throwError(() => new Error('409')));
		openPanel();

		items()[2].querySelector<HTMLButtonElement>('.task-inbox-action').click();

		expect(tasks.list).toHaveBeenCalledTimes(2);
	});

	describe('traduction terminée (F7)', () => {
		const translation = aTask({id: 't5', type: 'translation', title: 'Traduction de contrat.pdf', conversationId: 'c1', seen: true});
		const downloadAction = (): HTMLButtonElement => items()[0].querySelector('.task-inbox-action');

		beforeEach(() => {
			tasks.list.mockReturnValue(of([translation, aTask({id: 't6', type: 'translation', status: 'RUNNING', conversationId: 'c1'})]));
		});

		it('télécharge le fichier traduit, lu dans le détail de la tâche', () => {
			const save = jest.spyOn(fileDownload, 'downloadBlob').mockImplementation(() => undefined);
			tasks.get.mockReturnValue(of({...translation, result: {attachmentId: 42, filename: 'contrat_de.pdf'}}));
			openPanel();

			expect(downloadAction().getAttribute('aria-label')).toBe('tasks.download');
			expect(items()[1].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.cancel');
			downloadAction().click();

			expect(tasks.get).toHaveBeenCalledWith('t5');
			expect(conversations.downloadAttachment).toHaveBeenCalledWith('c1', 42);
			expect(save).toHaveBeenCalledWith(expect.any(Blob), 'contrat_de.pdf');
			expect(notif.error).not.toHaveBeenCalled();
		});

		it('signale un échec si le résultat manque ou si le fichier ne peut être lu', () => {
			const save = jest.spyOn(fileDownload, 'downloadBlob').mockImplementation(() => undefined);
			openPanel();

			downloadAction().click();
			tasks.get.mockReturnValue(of({...translation, result: {attachmentId: 42, filename: 'contrat_de.pdf'}}));
			conversations.downloadAttachment.mockReturnValue(throwError(() => new Error('404')));
			downloadAction().click();
			tasks.get.mockReturnValue(throwError(() => new Error('404')));
			downloadAction().click();

			expect(notif.error).toHaveBeenCalledTimes(3);
			expect(notif.error).toHaveBeenCalledWith('tasks.download.error');
			expect(save).not.toHaveBeenCalled();
		});

		it('ne propose pas de téléchargement pour une autre tâche ou une traduction sans conversation', () => {
			tasks.list.mockReturnValue(of([aTask({seen: true}), aTask({id: 't7', type: 'translation', seen: true})]));
			openPanel();

			expect(items().map(item => item.querySelector('.task-inbox-action'))).toEqual([null, null]);
		});
	});
});
