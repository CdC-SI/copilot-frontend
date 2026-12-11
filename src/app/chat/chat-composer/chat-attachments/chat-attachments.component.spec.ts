import {Component, Input, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {MatIcon} from '@angular/material/icon';
import {provideTranslateService} from '@ngx-translate/core';
import {Attachment} from '../../../shared/model/chat-history';
import {ChatStore} from '../../chat.store';
import {ChatAttachmentsComponent} from './chat-attachments.component';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	@Input() svgIcon: string;
}

describe('ChatAttachmentsComponent', () => {
	let fixture: ComponentFixture<ChatAttachmentsComponent>;
	let component: ChatAttachmentsComponent;
	let store: {
		attachments: ReturnType<typeof signal<Attachment[]>>;
		attachmentsPollingTimedOut: ReturnType<typeof signal<boolean>>;
		downloadAttachment: jest.Mock;
		retryAttachment: jest.Mock;
		removeAttachment: jest.Mock;
		cancelAttachment: jest.Mock;
		refreshAttachmentsStatus: jest.Mock;
	};

	const file = new File(['x'], 'a.pdf');
	const el = (): HTMLElement => fixture.nativeElement;
	const chips = (): HTMLElement[] => Array.from(el().querySelectorAll<HTMLElement>('.attachment-card'));
	const body = (chip: HTMLElement): HTMLElement => chip.querySelector('.attachment-body');
	const render = (attachments: Attachment[]): void => {
		store.attachments.set(attachments);
		fixture.detectChanges();
	};

	beforeEach(() => {
		store = {
			attachments: signal<Attachment[]>([]),
			attachmentsPollingTimedOut: signal(false),
			downloadAttachment: jest.fn(),
			retryAttachment: jest.fn(),
			removeAttachment: jest.fn(),
			cancelAttachment: jest.fn(),
			refreshAttachmentsStatus: jest.fn()
		};
		TestBed.configureTestingModule({imports: [ChatAttachmentsComponent], providers: [provideTranslateService(), {provide: ChatStore, useValue: store}]});
		TestBed.overrideComponent(ChatAttachmentsComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(ChatAttachmentsComponent);
		component = fixture.componentInstance;
		fixture.detectChanges();
	});

	it('n’affiche rien sans pièce jointe', () => {
		expect(el().querySelector('.attachments-container')).toBeNull();
	});

	it('affiche l’envoi en cours avec un bouton d’annulation', () => {
		render([{fileName: 'a.pdf', file, isUploading: true}]);

		expect(chips()[0].classList).toContain('busy');
		expect(chips()[0].querySelector('.upload-status').textContent).toBe('attachment.uploading');

		chips()[0].querySelector<HTMLButtonElement>('.attachment-remove').click();

		expect(store.cancelAttachment).toHaveBeenCalledWith({fileName: 'a.pdf', file, isUploading: true});
		expect(store.removeAttachment).not.toHaveBeenCalled();
	});

	it('affiche l’annulation en cours, bouton désactivé, sans téléchargement ni nouvel essai', () => {
		render([{id: 7, fileName: 'a.pdf', file, status: 'FAILED', errorCode: 'EMBEDDING_TIMEOUT', isCancelling: true}]);

		expect(chips()[0].classList).toContain('busy');
		expect(chips()[0].classList).not.toContain('failed');
		expect(chips()[0].querySelector('.upload-status').textContent).toBe('attachment.cancelling');
		expect(chips()[0].querySelector('.retry-button')).toBeNull();
		expect(chips()[0].querySelector<HTMLButtonElement>('.attachment-remove').disabled).toBe(true);
	});

	it('ne télécharge pas une pièce jointe traitée en cours d’annulation', () => {
		render([{id: 7, fileName: 'a.pdf', status: 'PROCESSED', isCancelling: true}]);

		body(chips()[0]).click();

		expect(store.downloadAttachment).not.toHaveBeenCalled();
	});

	it('affiche la taille d’une pièce jointe traitée et la télécharge au clic, à Entrée ou à Espace', () => {
		const processed: Attachment = {id: 1, fileName: 'b.pdf', fileSize: 12_345, status: 'PROCESSED'};
		render([processed]);

		body(chips()[0]).click();
		body(chips()[0]).dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
		body(chips()[0]).dispatchEvent(new KeyboardEvent('keydown', {key: ' '}));

		expect(chips()[0].classList).toContain('downloadable');
		expect(body(chips()[0]).getAttribute('role')).toBe('button');
		expect(chips()[0].querySelector('.attachment-meta').textContent.replace(/\s+/g, ' ').trim()).toBe('PDF · 12 Ko');
		expect(store.downloadAttachment).toHaveBeenCalledTimes(3);
		expect(store.downloadAttachment).toHaveBeenCalledWith(processed);
	});

	it('ne télécharge pas une pièce jointe non traitée', () => {
		render([{id: 2, fileName: 'c.pdf', status: 'PENDING'}]);

		body(chips()[0]).click();

		expect(store.downloadAttachment).not.toHaveBeenCalled();
	});

	it('supprime une pièce jointe sans la télécharger', () => {
		render([{id: 3, fileName: 'd.pdf', status: 'PROCESSED'}]);

		const remove = chips()[0].querySelector<HTMLButtonElement>('.attachment-remove');
		remove.click();

		expect(remove.getAttribute('aria-label')).toBe('attachment.remove');
		expect(store.removeAttachment).toHaveBeenCalledWith(3);
		expect(store.downloadAttachment).not.toHaveBeenCalled();
	});

	it('affiche la cause de l’échec et propose un nouvel essai si renvoyer le fichier peut réussir', () => {
		const failed: Attachment = {id: 4, fileName: 'e.pdf', file, status: 'FAILED', errorCode: 'UPLOAD_FAILED'};
		render([failed, {id: 5, fileName: 'f.pdf', file, status: 'FAILED', errorCode: 'FILE_TOO_LARGE'}, {id: 6, fileName: 'g.pdf', status: 'FAILED'}]);

		expect(chips().map(chip => chip.querySelector('.failed-status').textContent)).toEqual([
			'upload.errors.UPLOAD_FAILED',
			'upload.errors.FILE_TOO_LARGE',
			'attachment.failed'
		]);
		expect(chips().map(chip => !!chip.querySelector('.retry-button'))).toEqual([true, false, false]);

		chips()[0].querySelector<HTMLButtonElement>('.retry-button').click();
		expect(store.retryAttachment).toHaveBeenCalledWith(failed);
		expect(store.downloadAttachment).not.toHaveBeenCalled();
	});

	it('propose d’actualiser quand le suivi du traitement a expiré', () => {
		store.attachmentsPollingTimedOut.set(true);
		render([{id: 7, fileName: 'h.pdf', status: 'PENDING'}]);

		el().querySelector<HTMLButtonElement>('.polling-timeout-banner button').click();

		expect(store.refreshAttachmentsStatus).toHaveBeenCalled();
	});

	it('ne rend pas activable une pièce jointe non téléchargeable', () => {
		render([{fileName: 'a.pdf', file, isUploading: true}]);

		expect(body(chips()[0]).getAttribute('role')).toBeNull();
		expect(body(chips()[0]).getAttribute('tabindex')).toBeNull();
	});

	it('déduit le type de fichier de l’extension (couleur, icône, libellé)', () => {
		expect(component.fileKind('Rapport.final.DOCX')).toEqual({kind: 'word', icon: 'file_word', label: 'DOCX'});
		expect(component.fileKind('budget.xlsx').kind).toBe('excel');
		expect(component.fileKind('slides.pptx').kind).toBe('powerpoint');
		expect(component.fileKind('photo.jpeg').kind).toBe('image');
		expect(component.fileKind('note.txt').kind).toBe('text');
		expect(component.fileKind('archive.zip')).toEqual({kind: 'other', icon: 'file', label: 'ZIP'});
		expect(component.fileKind('.env')).toEqual({kind: 'other', icon: 'file', label: ''});
		expect(component.fileKind(undefined)).toEqual({kind: 'other', icon: 'file', label: ''});
	});

	it('affiche la vignette du type, une icône d’erreur en cas d’échec', () => {
		render([
			{id: 1, fileName: 'a.pdf', status: 'PROCESSED'},
			{id: 2, fileName: 'b.docx', status: 'FAILED'}
		]);

		expect(chips().map(chip => chip.querySelector('.attachment-icon').className)).toEqual(['attachment-icon kind-pdf', 'attachment-icon kind-failed']);
		expect(fixture.debugElement.queryAll(By.css('.attachment-icon mat-icon')).map(icon => icon.componentInstance.svgIcon)).toEqual([
			'file_pdf',
			'exclamation_triangle'
		]);
	});

	it('canRetry exige le fichier d’origine', () => {
		expect(component.canRetry({status: 'FAILED'})).toBe(false);
		expect(component.canRetry({status: 'PROCESSED', file})).toBe(false);
	});
});
