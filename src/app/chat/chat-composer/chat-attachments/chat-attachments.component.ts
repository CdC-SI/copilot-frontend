import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {DecimalPipe} from '@angular/common';
import {MatButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatProgressSpinner} from '@angular/material/progress-spinner';
import {TranslatePipe} from '@ngx-translate/core';
import {Attachment} from '../../../shared/model/chat-history';
import {isRetryableUploadError, uploadErrorKey} from '../../../shared/utils/upload-error.utils';
import {ChatStore} from '../../chat.store';

/** Famille de fichier : couleur et icône de la vignette ; `label` : extension affichée (`PDF`, `DOCX`…). */
export interface FileKind {
	kind: 'pdf' | 'word' | 'excel' | 'powerpoint' | 'image' | 'text' | 'other';
	icon: string;
	label: string;
}

const KINDS: [FileKind['kind'], string, string[]][] = [
	['pdf', 'file_pdf', ['pdf']],
	['word', 'file_word', ['doc', 'docx', 'odt', 'rtf']],
	['excel', 'file_excel', ['xls', 'xlsx', 'ods', 'csv']],
	['powerpoint', 'file_powerpoint', ['ppt', 'pptx', 'odp']],
	['image', 'file_image', ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'webp']],
	['text', 'file_text', ['txt', 'md', 'html', 'htm', 'xml', 'json', 'eml', 'msg']]
];

/** Famille d'un fichier d'après son extension. */
export function fileKind(fileName: string | undefined): FileKind {
	const dot = fileName?.lastIndexOf('.') ?? -1;
	const extension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
	const [kind, icon] = KINDS.find(([, , extensions]) => extensions.includes(extension)) ?? ['other', 'file'];
	return {kind, icon, label: extension.toUpperCase()};
}

/** Pièces jointes du composer, pas encore envoyées (vignettes) : progression, échec, nouvel essai, suppression, téléchargement et délai dépassé. */
@Component({
	selector: 'zco-chat-attachments',
	templateUrl: './chat-attachments.component.html',
	styleUrl: './chat-attachments.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MatButton, MatIcon, MatProgressSpinner, DecimalPipe, TranslatePipe]
})
export class ChatAttachmentsComponent {
	protected readonly store = inject(ChatStore);

	/** Envoi, traitement ou annulation en cours. */
	isBusy(attachment: Attachment): boolean {
		return !!attachment.isUploading || !!attachment.isCancelling;
	}

	canDownload(attachment: Attachment): boolean {
		return attachment.status === 'PROCESSED' && !attachment.isCancelling;
	}

	canRetry(attachment: Attachment): boolean {
		return attachment.status === 'FAILED' && !attachment.isCancelling && !!attachment.file && isRetryableUploadError(attachment.errorCode);
	}

	failureKey(attachment: Attachment): string {
		return attachment.errorCode ? uploadErrorKey(attachment.errorCode) : 'attachment.failed';
	}

	fileKind(fileName: string | undefined): FileKind {
		return fileKind(fileName);
	}

	download(attachment: Attachment): void {
		if (this.canDownload(attachment)) this.store.downloadAttachment(attachment);
	}

	cancel(attachment: Attachment): void {
		this.store.cancelAttachment(attachment);
	}
}
