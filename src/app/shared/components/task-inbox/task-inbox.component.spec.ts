import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, of, throwError} from 'rxjs';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../../../testing/angular';
import {provideTestIcons} from '../../../../testing/shared-components';
import {BackgroundTask} from '../../model/task';
import {ConversationService} from '../../services/conversation.service';
import {TaskService} from '../../services/task.service';
import * as fileDownload from '../../utils/file-download.utils';
import {TASKS_POLL_INTERVAL_MS, TaskInboxComponent} from './task-inbox.component';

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
	let tasks: {unseen: jest.Mock; list: jest.Mock; get: jest.Mock; cancel: jest.Mock; retry: jest.Mock; markSeen: jest.Mock};
	let conversations: {downloadAttachment: jest.Mock};

	const el = (): HTMLElement => fixture.nativeElement;
	const trigger = (): HTMLButtonElement => el().querySelector('.task-inbox-trigger');
	const badge = (): HTMLElement => el().querySelector('.mat-badge');
	const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.task-inbox-item'));
	const poll = (ms = TASKS_POLL_INTERVAL_MS): void => {
		jest.advanceTimersByTime(ms);
		fixture.detectChanges();
	};
	const openPanel = (): void => {
		trigger().click();
		fixture.detectChanges();
	};

	beforeEach(() => {
		jest.useFakeTimers();
		notif = notificationMock();
		unseen = [];
		tasks = {
			unseen: jest.fn(() => (unseen instanceof Error ? throwError(() => unseen) : of(unseen))),
			list: jest.fn(() =>
				of([aTask(), aTask({id: 't2', title: 'Traduction', status: 'FAILED', error: 'Fichier illisible.'}), aTask({id: 't3', status: 'RUNNING'})])
			),
			get: jest.fn((id: string) => of(aTask({id}))),
			cancel: jest.fn((id: string) => of(aTask({id, status: 'CANCELLED'}))),
			retry: jest.fn((id: string) => of(aTask({id, title: 'Traduction', status: 'QUEUED'}))),
			markSeen: jest.fn(() => of(undefined))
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
		fixture = TestBed.createComponent(TaskInboxComponent);
		fixture.detectChanges();
	});

	afterEach(() => {
		jest.restoreAllMocks();
		document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
		fixture.destroy();
		jest.useRealTimers();
	});

	it('signale les tâches terminées non vues par une pastille, sans notifier celles trouvées au démarrage', () => {
		unseen = [aTask(), aTask({id: 't2', status: 'FAILED'})];
		poll(0);

		expect(badge().classList).not.toContain('mat-badge-hidden');
		expect(el().querySelector('.mat-badge-content').textContent).toBe('2');
		expect(trigger().getAttribute('aria-label')).toBe('tasks.open.unseen');
		expect(notif.success).not.toHaveBeenCalled();
		expect(notif.error).not.toHaveBeenCalled();
	});

	it('notifie une fois chaque tâche qui se termine pendant la session, à nouveau si elle est relancée', () => {
		poll(0);
		expect(badge().classList).toContain('mat-badge-hidden');
		expect(trigger().getAttribute('aria-label')).toBe('tasks.open');

		unseen = [aTask(), aTask({id: 't2', title: 'Traduction', status: 'FAILED'})];
		poll();
		poll();
		unseen = [aTask({finishedAt: '2026-12-11T09:00:00Z'})];
		poll();

		expect(notif.success).toHaveBeenCalledTimes(2);
		expect(notif.success).toHaveBeenCalledWith({message: 'tasks.notification.succeeded', messageParams: {title: 'Résumé du dossier'}});
		expect(notif.error).toHaveBeenCalledTimes(1);
		expect(notif.error).toHaveBeenCalledWith({message: 'tasks.notification.failed', messageParams: {title: 'Traduction'}});
	});

	it('continue d’interroger après une erreur', () => {
		unseen = new Error('503');
		poll(0);
		unseen = [aTask()];
		poll();

		expect(tasks.unseen).toHaveBeenCalledTimes(2);
		expect(el().querySelector('.mat-badge-content').textContent).toBe('1');
	});

	it('liste les tâches à l’ouverture et marque vues les tâches terminées', () => {
		unseen = [aTask(), aTask({id: 't2', status: 'FAILED'})];
		poll(0);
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
		poll(0);

		openPanel();
		unseen = [aTask()];
		poll();

		expect(tasks.markSeen).toHaveBeenNthCalledWith(1, 't1');
		expect(notif.success).not.toHaveBeenCalled();
	});

	it('recharge le panneau ouvert tant que des tâches restent non vues', () => {
		poll(0);
		tasks.list.mockReturnValue(throwError(() => new Error('503')));
		openPanel();
		tasks.list.mockReturnValue(of([aTask()]));
		unseen = [aTask()];
		poll();

		expect(tasks.list).toHaveBeenCalledTimes(2);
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
		poll(0);
		openPanel();
		expect(tasks.list).toHaveBeenLastCalledWith(false);
		tasks.list.mockReturnValue(
			new Observable<BackgroundTask[]>(subscriber => void setTimeout(() => subscriber.next([aTask({id: 't2', status: 'FAILED'})]), 10))
		);
		unseen = [aTask({id: 't9'})];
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
		poll(0);
		tasks.list.mockReturnValue(throwError(() => new Error('503')));

		openPanel();

		expect(tasks.markSeen).not.toHaveBeenCalled();
		expect(el().querySelector('.mat-badge-content').textContent).toBe('1');
	});

	it('rafraîchit le panneau ouvert quand une tâche se termine, plus après sa fermeture', () => {
		poll(0);
		tasks.list.mockReturnValue(of([aTask({status: 'RUNNING', finishedAt: undefined})]));
		openPanel();
		expect(items()[0].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.cancel');

		tasks.list.mockReturnValue(of([aTask({status: 'FAILED'})]));
		unseen = [aTask({status: 'FAILED'})];
		poll();

		expect(notif.error).toHaveBeenCalledTimes(1);
		expect(items()[0].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.retry');
		expect(tasks.markSeen.mock.calls).toEqual([['t1']]);
		expect(badge().classList).toContain('mat-badge-hidden');

		document.querySelector<HTMLElement>('.cdk-overlay-backdrop').click();
		fixture.detectChanges();
		unseen = [aTask({id: 't2'})];
		poll();

		expect(tasks.list).toHaveBeenCalledTimes(2);
	});

	it('garde la liste affichée si son rafraîchissement échoue', () => {
		poll(0);
		openPanel();
		tasks.list.mockReturnValue(throwError(() => new Error('503')));
		unseen = [aTask({id: 't9'})];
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
		expect(items()[2].querySelector('.task-inbox-item-meta').textContent).toContain('tasks.status.CANCELLED');
		expect(items()[1].querySelector('.task-inbox-item-meta').textContent).toContain('tasks.status.QUEUED');
		expect(items()[1].querySelector('.task-inbox-action').getAttribute('aria-label')).toBe('tasks.cancel');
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
