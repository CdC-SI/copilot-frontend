import {ChangeDetectionStrategy, Component, OnInit, inject} from '@angular/core';
import {DatePipe} from '@angular/common';
import {MatIcon} from '@angular/material/icon';
import {MatCard, MatCardContent} from '@angular/material/card';
import {TranslatePipe} from '@ngx-translate/core';
import {SourceLanguage} from '../shared/model/source-language';
import {LanguageNamePipe} from '../shared/pipes/language-name.pipe';
import {SourceLanguageService} from '../shared/services/source-language.service';
import {injectCurrentLang} from '../shared/utils/language-name';
import {KeyboardShortcutsComponent} from '../shared/components/keyboard-shortcuts/keyboard-shortcuts.component';

/** A help illustration (example image). */
interface HelpImage {
	titleKey: string;
	descriptionKey?: string;
	src: string;
}

/** A help tutorial video. Reserved for future use. */
interface HelpVideo {
	titleKey: string;
	descriptionKey?: string;
	src: string;
	thumbnail?: string;
}

/** A downloadable explanatory document. */
interface HelpDocument {
	titleKey: string;
	descriptionKey?: string;
	src: string;
	fileName: string;
}

@Component({
	selector: 'zco-tips',
	templateUrl: './tips.component.html',
	styleUrls: ['./tips.component.scss'],
	changeDetection: ChangeDetectionStrategy.Eager,
	imports: [MatIcon, MatCard, MatCardContent, DatePipe, LanguageNamePipe, TranslatePipe, KeyboardShortcutsComponent]
})
export class TipsComponent implements OnInit {
	images: HelpImage[] = [
		{
			titleKey: 'tips.items.read_answer.title',
			descriptionKey: 'tips.items.read_answer.description',
			src: 'assets/images/ZIA-CommentLireReponse.png'
		}
	];

	videos: HelpVideo[] = [];

	documents: HelpDocument[] = [
		{
			titleKey: 'tips.items.formation_initiale.title',
			descriptionKey: 'tips.items.formation_initiale.description',
			src: 'assets/docs/P-ZIA-FormationInitiale-v2.pdf',
			fileName: 'P-ZIA-FormationInitiale-v2.pdf'
		}
	];

	selectedImage: HelpImage | null = null;

	/** Langues sources de traduction validées (F29) ; section masquée si la liste est vide ou indisponible. */
	sourceLanguages: SourceLanguage[] = [];
	readonly lang = injectCurrentLang();
	private readonly sourceLanguageService = inject(SourceLanguageService);

	ngOnInit(): void {
		this.sourceLanguageService.getAll(true).subscribe({
			next: languages => (this.sourceLanguages = languages),
			error: () => (this.sourceLanguages = [])
		});
	}

	openImage(image: HelpImage): void {
		this.selectedImage = image;
	}

	closeImage(): void {
		this.selectedImage = null;
	}

	downloadDocument(doc: HelpDocument): void {
		const a = document.createElement('a');
		a.href = doc.src;
		a.download = doc.fileName;
		a.target = '_blank';
		a.rel = 'noopener';
		a.click();
	}

	playVideoFullscreen(event: Event): void {
		const card = event.currentTarget as HTMLElement;
		const video = card.querySelector('video');
		if (video) {
			video.play().catch(() => {});
			void video.requestFullscreen?.();
		}
	}
}
