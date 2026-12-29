import {Component, WritableSignal, input, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {provideTranslateService} from '@ngx-translate/core';
import {Subject, of} from 'rxjs';
import {aSource} from '../../../testing/stream-events';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {Artifact} from '../../shared/model/artifact';
import {Attachment, MessageSource} from '../../shared/model/chat-history';
import {ChatMessage, ChatMessageSource} from '../../shared/model/chat-message';
import {ConversationService} from '../../shared/services/conversation.service';
import {ArtifactsStore} from '../artifacts/artifacts.store';
import {ChatAttachmentsStore} from '../chat-attachments.store';
import {ChatStore} from '../chat.store';
import {ContentPanelComponent} from './content-panel.component';
import {ContentPanelStore} from './content-panel.store';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

const anArtifact = (patch: Partial<Artifact> = {}): Artifact => ({
	id: 'a1',
	type: 'document',
	title: 'Courrier',
	createdAt: '2026-12-14T09:00:00Z',
	updatedAt: '2026-12-14T09:00:00Z',
	...patch
});

const anAttachment = (patch: Partial<Attachment> = {}): Attachment => ({
	id: 1,
	fileName: 'note.pdf',
	fileSize: 2000,
	status: 'PROCESSED',
	isUploading: false,
	sent: true,
	...patch
});

const message = (clientId: string, source: ChatMessageSource, text: string, sources?: MessageSource[]): ChatMessage => ({
	clientId,
	source,
	message: text,
	timestamp: new Date(),
	sources
});

describe('ContentPanelComponent', () => {
	let fixture: ComponentFixture<ContentPanelComponent>;
	let viewer: SourceViewerStore;
	let content: ContentPanelStore;
	let artifacts: {artifacts: WritableSignal<Artifact[]>; isOpen: WritableSignal<boolean>; open: jest.Mock; close: jest.Mock};
	let sent: WritableSignal<Attachment[]>;
	let messages: WritableSignal<ChatMessage[]>;
	let conversationService: {downloadAttachment: jest.Mock};
	const element = (): HTMLElement => fixture.nativeElement;
	const query = <T extends Element = HTMLElement>(selector: string): T | null => element().querySelector<T>(selector);
	const items = (group: string): HTMLButtonElement[] => Array.from(element().querySelectorAll<HTMLButtonElement>(`.content-${group} .content-item`));
	const render = async (): Promise<void> => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const cited = aSource({documentId: 'chunk-1', citation: 1, title: 'Directive AVS', pageNumber: '4'});
	const uncited = aSource({documentId: 'chunk-2', citation: undefined, title: undefined, link: 'https://example.ch/docs/guide.pdf', type: 'URL'});
	const unresolvable = aSource({documentId: undefined, citation: 3});

	beforeEach(() => {
		artifacts = {
			artifacts: signal([]),
			isOpen: signal(false),
			open: jest.fn(() => artifacts.isOpen.set(true)),
			close: jest.fn(() => artifacts.isOpen.set(false))
		};
		sent = signal([]);
		messages = signal([]);
		conversationService = {downloadAttachment: jest.fn(() => of(new Blob(['%PDF'])))};
		TestBed.configureTestingModule({
			imports: [ContentPanelComponent],
			providers: [
				provideTranslateService(),
				ContentPanelStore,
				SourceViewerStore,
				{provide: ArtifactsStore, useValue: artifacts},
				{provide: ChatAttachmentsStore, useValue: {sent}},
				{provide: ChatStore, useValue: {messages, currentConversation: signal({conversationId: 'c1'}), focusRequests: new Subject<void>()}},
				{provide: ConversationService, useValue: conversationService}
			]
		});
		TestBed.overrideComponent(ContentPanelComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		viewer = TestBed.inject(SourceViewerStore);
		content = TestBed.inject(ContentPanelStore);
		content.openList();
	});

	afterEach(() => fixture.destroy());

	it('indique un contenu vide et place le focus sur le titre', async () => {
		fixture = TestBed.createComponent(ContentPanelComponent);
		await render();

		expect(query('.content-empty')?.textContent).toContain('contentPanel.empty');
		expect(query('.content-group')).toBeNull();
		expect(document.activeElement).toBe(query('#content-panel-title'));
	});

	it('liste les documents et les ouvre dans le panneau', async () => {
		artifacts.artifacts.set([anArtifact(), anArtifact({id: 'a2', type: 'presentation', title: 'Diapos'})]);
		fixture = TestBed.createComponent(ContentPanelComponent);
		await render();

		const [document, presentation] = items('documents');
		expect(document.textContent).toContain('contentPanel.document');
		expect(presentation.textContent).toContain('contentPanel.presentation');
		presentation.click();

		expect(artifacts.open).toHaveBeenCalledWith('a2');
		expect(content.lastKey()).toBe('artifact:a2');
	});

	it('liste les pièces jointes envoyées et ouvre les lisibles avec précédent / suivant', async () => {
		sent.set([
			anAttachment(),
			anAttachment({id: 2, fileName: 'scan.png', fileSize: undefined}),
			anAttachment({id: 3, fileName: 'a_de.pdf', status: 'PENDING'}),
			anAttachment({id: 4, fileName: 'x.pdf', status: 'FAILED', errorCode: 'FILE_TYPE_UNSUPPORTED'}),
			anAttachment({id: 5, fileName: 'y.pdf', status: 'FAILED'})
		]);
		fixture = TestBed.createComponent(ContentPanelComponent);
		await render();

		const list = items('attachments');
		expect(list.map(item => item.disabled)).toEqual([false, false, true, true, true]);
		expect(list[0].textContent).toContain('2 Ko');
		expect(list[2].textContent).toContain('contentPanel.processing');
		expect(list[3].querySelector('.content-failed')?.textContent).toContain('upload.errors.FILE_TYPE_UNSUPPORTED');
		expect(list[4].querySelector('.content-failed')?.textContent).toContain('attachment.failed');

		list[1].click();
		expect(content.lastKey()).toBe('attachment:2');
		expect(viewer.target()).toEqual(expect.objectContaining({kind: 'file', title: 'scan.png'}));
		expect(viewer.position()).toEqual({current: 2, total: 2});
		viewer.previous();
		const target = viewer.target();
		if (target?.kind === 'file') target.load().subscribe();
		expect(conversationService.downloadAttachment).toHaveBeenCalledWith('c1', 1);
	});

	it('liste les sources de la dernière réponse sourcée, avec la question posée', async () => {
		messages.set([
			message('q1', ChatMessageSource.USER, 'Âge de la retraite ?'),
			message('r1', ChatMessageSource.LLM, '65 ans [1]', [uncited, unresolvable, cited]),
			message('q2', ChatMessageSource.USER, 'Merci'),
			message('r2', ChatMessageSource.LLM, 'Avec plaisir', [])
		]);
		fixture = TestBed.createComponent(ContentPanelComponent);
		await render();

		expect(query('.content-question')?.textContent).toContain('contentPanel.sources.question');
		const list = items('sources');
		expect(list).toHaveLength(2);
		expect(list[0].querySelector('.content-citation')?.textContent).toBe('1');
		expect(list[0].textContent).toContain('Directive AVS');
		expect(list[0].textContent).toContain('sourceList.meta.page');
		expect(list[1].textContent).toContain('guide.pdf');

		list[1].click();
		expect(viewer.target()).toEqual({kind: 'source', source: uncited});
		expect(viewer.owner()).toBe('r1');
		expect(content.lastKey()).toBe('source:1');
	});

	it('montre les sources de la réponse dont une source a été ouverte, puis rend le focus à l’élément lu au retour', async () => {
		messages.set([
			message('r1', ChatMessageSource.FAQ, 'FAQ', [cited]),
			message('q2', ChatMessageSource.USER, 'Autre question'),
			message('r2', ChatMessageSource.LLM, 'Réponse', [uncited])
		]);
		viewer.open(cited, [cited], 'r1');
		TestBed.tick();
		viewer.close();
		content.opened('source:0');
		fixture = TestBed.createComponent(ContentPanelComponent);
		await render();

		expect(query('.content-question')).toBeNull();
		expect(items('sources')[0].textContent).toContain('Directive AVS');
		expect(document.activeElement).toBe(items('sources')[0]);
	});

	it('se ferme par son bouton', async () => {
		fixture = TestBed.createComponent(ContentPanelComponent);
		await render();

		query<HTMLButtonElement>('.content-close')?.click();

		expect(content.view()).toBeNull();
	});
});
