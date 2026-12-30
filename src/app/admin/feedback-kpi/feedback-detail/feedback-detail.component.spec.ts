import {Component, input} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {provideTranslateService} from '@ngx-translate/core';
import {MarkdownComponent} from 'ngx-markdown';
import {of, throwError} from 'rxjs';
import {aMessageFeedback, aSourceFeedback, provideFakeIcons} from '../../../../testing/admin';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../../../testing/angular';
import {SourceComponent} from '../../../shared/components/source-list/source/source.component';
import {FeedbackEntry, FeedbackStatus, FeedbackView} from '../../../shared/model/feedback';
import {MessageSource} from '../../../shared/model/chat-history';
import {UploadService} from '../../../shared/services/upload.service';
import * as fileDownload from '../../../shared/utils/file-download.utils';
import {FeedbackStatusSelectComponent} from '../feedback-status-select/feedback-status-select.component';
import {FeedbackDetailComponent} from './feedback-detail.component';

@Component({selector: 'markdown', template: '{{ data() }}'})
class MarkdownStubComponent {
	readonly data = input<string>();
}

@Component({selector: 'zco-source', template: '{{ source().link }}'})
class SourceStubComponent {
	readonly source = input<MessageSource>();
}

describe('FeedbackDetailComponent', () => {
	let fixture: ComponentFixture<FeedbackDetailComponent>;
	let notifications: NotificationMock;
	let uploadService: {downloadSourceDocument: jest.Mock};
	let steps: number[];
	let statuses: FeedbackStatus[];
	let closed: number;
	const element = (): HTMLElement => fixture.nativeElement;
	const text = (): string => element().textContent?.replace(/\s+/g, ' ') ?? '';
	const button = (selector: string): HTMLButtonElement => element().querySelector<HTMLButtonElement>(selector);
	const key = (target: Element, name: string): void => {
		target.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));
	};

	const render = (entry: FeedbackEntry, view: FeedbackView = 'ANSWERS', position = 2, total = 3): void => {
		fixture.componentRef.setInput('view', view);
		fixture.componentRef.setInput('entry', entry);
		fixture.componentRef.setInput('position', position);
		fixture.componentRef.setInput('total', total);
		fixture.detectChanges();
	};

	beforeEach(() => {
		jest.spyOn(fileDownload, 'openOrDownloadBlob').mockImplementation(() => undefined);
		notifications = notificationMock();
		uploadService = {downloadSourceDocument: jest.fn(() => of(new Blob(['%PDF'])))};
		TestBed.configureTestingModule({
			imports: [FeedbackDetailComponent],
			providers: [provideTranslateService(), provideFakeIcons(), provideNotificationMock(notifications), {provide: UploadService, useValue: uploadService}]
		});
		TestBed.overrideComponent(FeedbackDetailComponent, {
			remove: {imports: [MarkdownComponent, SourceComponent]},
			add: {imports: [MarkdownStubComponent, SourceStubComponent]}
		});
		fixture = TestBed.createComponent(FeedbackDetailComponent);
		steps = [];
		statuses = [];
		closed = 0;
		fixture.componentInstance.step.subscribe(delta => steps.push(delta));
		fixture.componentInstance.statusChange.subscribe(status => statuses.push(status));
		fixture.componentInstance.closed.subscribe(() => closed++);
	});

	afterEach(() => jest.restoreAllMocks());

	it('affiche le contexte complet d’un passage de réponse', () => {
		render(
			aMessageFeedback({
				segment: '65 ans',
				sentence: 'L’âge de référence est de 65 ans.',
				sources: [{type: 'FILE', link: 'directive-avs.pdf'}]
			}),
			'PASSAGES'
		);

		expect(text()).toContain('admin.feedback.view.PASSAGES');
		expect(text()).toContain('feedback.category.INCOMPLETE_ANSWER');
		expect(element().querySelector('.comment')?.textContent).toBe('Il manque la LPP');
		expect(element().querySelector('.segment mark')?.textContent).toBe('65 ans');
		expect(element().querySelector('.sentence')?.textContent).toBe('L’âge de référence est de 65 ans.');
		expect(element().querySelector('.question')?.textContent).toBe('Quel est l’âge de la retraite ?');
		expect(element().querySelector('markdown')?.textContent).toBe('L’âge de référence est de **65 ans**.');
		expect(element().querySelector('zco-source')?.textContent).toBe('directive-avs.pdf');
		expect(element().querySelector('.neg')?.textContent).toContain('👎');
		expect(element().querySelector('.document')).toBeNull();
	});

	it('affiche langues, modèle et correction d’une traduction', () => {
		render(
			aMessageFeedback({
				feedbackType: 'TRANSLATION',
				category: undefined,
				comment: undefined,
				errorType: 'TERMINOLOGY',
				correction: 'impotent',
				sourceLanguage: 'de',
				targetLanguage: 'fr',
				model: 'gpt',
				promptVersion: '3'
			}),
			'TRANSLATIONS'
		);

		expect(text()).toContain('translation-feedback.type.TERMINOLOGY');
		expect(text()).toContain('de → fr');
		expect(text()).toContain('gpt (admin.feedback.promptVersion 3)');
		expect(text()).toContain('admin.feedback.sourceText');
		expect(text()).toContain('admin.feedback.translation');
		expect(element().querySelector('.correction')?.textContent).toBe('impotent');
		expect(element().querySelector('.comment')).toBeNull();
	});

	it('remplace langues et modèle inconnus', () => {
		render(aMessageFeedback({feedbackType: 'TRANSLATION', question: undefined, answer: undefined}), 'TRANSLATIONS');

		expect(text()).toContain('? → ?');
		expect(text()).not.toContain('admin.feedback.promptVersion');
		expect(element().querySelector('.question')).toBeNull();
		expect(element().querySelector('markdown')).toBeNull();
	});

	it('navigue au clic et au clavier, sauf aux extrémités et dans un champ', () => {
		render(aMessageFeedback());

		expect(text()).toContain('admin.feedback.position');
		button('.previous').click();
		button('.next').click();
		key(element(), 'ArrowRight');
		key(element(), 'ArrowLeft');
		key(element().querySelector('zco-feedback-status-select mat-select'), 'ArrowRight');
		expect(steps).toEqual([-1, 1, 1, -1]);

		render(aMessageFeedback(), 'ANSWERS', 1, 1);
		expect(button('.previous').disabled).toBe(true);
		expect(button('.next').disabled).toBe(true);
		fixture.componentInstance.go(1);
		fixture.componentInstance.go(-1);
		expect(steps).toHaveLength(4);
	});

	it('se ferme au clic et avec Échap', () => {
		render(aMessageFeedback());

		button('.close').click();
		key(element(), 'Escape');

		expect(closed).toBe(2);
	});

	it('marque traité en un clic et relaie le changement de statut', () => {
		render(aMessageFeedback());

		button('.treat').click();
		fixture.debugElement.query(By.directive(FeedbackStatusSelectComponent)).componentInstance.statusChange.emit('OBSOLETE');

		expect(statuses).toEqual(['TREATED', 'OBSOLETE']);
		render(aMessageFeedback({status: 'TREATED', score: 1}));
		expect(button('.treat')).toBeNull();
		expect(element().querySelector('.pos')?.textContent).toContain('👍');
	});

	it('télécharge le document d’un feedback de source', () => {
		render(aSourceFeedback(), 'SOURCES');

		expect(element().querySelector('.document-title')?.textContent).toBe('directive-avs.pdf');
		button('.download').click();

		expect(uploadService.downloadSourceDocument).toHaveBeenCalledWith('directive-avs.pdf');
		expect(fileDownload.openOrDownloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'directive-avs.pdf');
	});

	it('télécharge par identifiant sans titre et notifie un échec', () => {
		uploadService.downloadSourceDocument.mockReturnValue(throwError(() => new Error('404')));
		render(aSourceFeedback({documentTitle: undefined}), 'SOURCES');

		button('.download').click();

		expect(uploadService.downloadSourceDocument).toHaveBeenCalledWith('doc-1');
		expect(notifications.error).toHaveBeenCalledWith('admin.feedback.download.error');
		expect(fileDownload.openOrDownloadBlob).not.toHaveBeenCalled();
	});

	it('propose un lien pour une page web', () => {
		render(aSourceFeedback({documentTitle: undefined, documentUrl: 'https://www.ahv-iv.ch/fr/'}), 'SOURCES');

		expect(element().querySelector<HTMLAnchorElement>('.document a')?.href).toBe('https://www.ahv-iv.ch/fr/');
		expect(button('.download')).toBeNull();
	});
});
