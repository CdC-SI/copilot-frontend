import {Component, EventEmitter, Input, Output, output, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {By} from '@angular/platform-browser';
import {provideTranslateService} from '@ngx-translate/core';
import {aChatTitle} from '../../../testing/fixtures';
import {ChatHistoryComponent} from '../../shared/components/chat-history/chat-history.component';
import {ChatTitle} from '../../shared/model/chat-history';
import {ChatStore} from '../chat.store';
import {DossierOpenerComponent} from '../dossier/dossier-opener/dossier-opener.component';
import {ChatSidebarComponent} from './chat-sidebar.component';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	@Input() svgIcon: string;
}

@Component({selector: 'zco-chat-history', template: ''})
class ChatHistoryStubComponent {
	@Input() titles: ChatTitle[];
	@Output() readonly conversationSelected = new EventEmitter<ChatTitle>();
	@Output() readonly conversationDeleted = new EventEmitter<ChatTitle>();
	@Output() readonly conversationRenamed = new EventEmitter<{conversationId: string; title: string}>();
}

@Component({selector: 'zco-dossier-opener', template: ''})
class DossierOpenerStubComponent {
	readonly closed = output<'cancelled' | 'opened'>();
}

describe('ChatSidebarComponent', () => {
	let fixture: ComponentFixture<ChatSidebarComponent>;
	const titles = [aChatTitle()];
	const store = {
		isRegistered: signal(true),
		canUseDossiers: signal(true),
		conversationTitles: signal(titles),
		newChat: jest.fn(),
		selectConversation: jest.fn(),
		deleteConversation: jest.fn(),
		renameConversation: jest.fn()
	};
	const history = (): ChatHistoryStubComponent =>
		fixture.debugElement.query(By.directive(ChatHistoryStubComponent))?.componentInstance as ChatHistoryStubComponent;

	beforeEach(() => {
		store.isRegistered.set(true);
		store.canUseDossiers.set(true);
		TestBed.configureTestingModule({imports: [ChatSidebarComponent], providers: [provideTranslateService(), {provide: ChatStore, useValue: store}]});
		TestBed.overrideComponent(ChatSidebarComponent, {
			remove: {imports: [MatIcon, ChatHistoryComponent, DossierOpenerComponent]},
			add: {imports: [MatIconStubComponent, ChatHistoryStubComponent, DossierOpenerStubComponent]}
		});
		fixture = TestBed.createComponent(ChatSidebarComponent);
		fixture.detectChanges();
	});

	it('démarre une nouvelle conversation', () => {
		fixture.nativeElement.querySelector('button').click();

		expect(store.newChat).toHaveBeenCalled();
	});

	it('affiche l’historique et relaie ses événements vers le store', () => {
		const rename = {conversationId: 'c1', title: 'Nouveau'};
		history().conversationSelected.emit(titles[0]);
		history().conversationDeleted.emit(titles[0]);
		history().conversationRenamed.emit(rename);

		expect(history().titles).toBe(titles);
		expect(store.selectConversation).toHaveBeenCalledWith(titles[0]);
		expect(store.deleteConversation).toHaveBeenCalledWith(titles[0]);
		expect(store.renameConversation).toHaveBeenCalledWith(rename);
	});

	it('sans accès aux dossiers, garde l’historique mais masque l’ouverture d’un dossier', () => {
		store.canUseDossiers.set(false);
		fixture.detectChanges();

		expect(history()).toBeDefined();
		expect(fixture.nativeElement.querySelector('.open-dossier')).toBeNull();
	});

	it('masque l’historique et l’ouverture d’un dossier aux utilisateurs non inscrits', () => {
		store.isRegistered.set(false);
		store.canUseDossiers.set(false);
		fixture.detectChanges();

		expect(history()).toBeUndefined();
		expect(fixture.nativeElement.querySelector('.open-dossier')).toBeNull();
	});

	describe('ouverture d’un dossier', () => {
		const toggle = (): HTMLButtonElement | null => fixture.nativeElement.querySelector('.open-dossier');
		const opener = (): DossierOpenerStubComponent | undefined =>
			fixture.debugElement.query(By.directive(DossierOpenerStubComponent))?.componentInstance as DossierOpenerStubComponent | undefined;

		beforeEach(() => {
			document.body.appendChild(fixture.nativeElement);
			toggle().click();
			fixture.detectChanges();
		});

		afterEach(() => fixture.nativeElement.remove());

		it('déplie la saisie du NAVS à la place du bouton', () => {
			expect(toggle()).toBeNull();
			expect(opener()).toBeDefined();
		});

		it('rend le focus au bouton après une annulation', () => {
			opener().closed.emit('cancelled');
			fixture.detectChanges();

			expect(opener()).toBeUndefined();
			expect(document.activeElement).toBe(toggle());
		});

		it('laisse le focus au chat une fois le dossier ouvert', () => {
			opener().closed.emit('opened');
			fixture.detectChanges();

			expect(toggle()).not.toBeNull();
			expect(document.activeElement).not.toBe(toggle());
		});
	});
});
