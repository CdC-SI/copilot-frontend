import {ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild} from '@angular/core';
import {FormControl, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButton} from '@angular/material/button';
import {MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle} from '@angular/material/dialog';
import {MatError, MatFormField, MatHint, MatLabel} from '@angular/material/form-field';
import {MatInput} from '@angular/material/input';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective} from '@oblique/oblique';
import {Observable, finalize} from 'rxjs';
import {EMAIL_ADDRESS_PATTERN, UserEmailStatus, userEmailErrorKey} from '../../model/user-email';
import {UserMailService} from '../../services/user-mail.service';

/** Étape du dialogue : lecture, échec de la lecture, adresse validée, saisie de l'adresse, saisie du code reçu. */
export type UserMailStep = 'loading' | 'error' | 'verified' | 'address' | 'code';

/**
 * « Mon adresse e-mail » (F25a) : adresse validée (modifiable), sinon saisie de l'adresse (suggestion du backend),
 * envoi d'un code à 6 chiffres, puis validation du code (renvoi possible). Les erreurs du backend sont affichées ici.
 */
@Component({
	selector: 'zco-user-mail-dialog',
	templateUrl: './user-mail-dialog.component.html',
	styleUrl: './user-mail-dialog.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MatDialogTitle,
		MatDialogContent,
		MatDialogActions,
		MatDialogClose,
		ReactiveFormsModule,
		MatFormField,
		MatLabel,
		MatHint,
		MatError,
		MatInput,
		MatButton,
		ObButtonDirective,
		TranslatePipe
	]
})
export class UserMailDialogComponent {
	readonly step = signal<UserMailStep>('loading');
	readonly status = signal<UserEmailStatus | null>(null);
	readonly busy = signal(false);
	readonly errorKey = signal<string | null>(null);
	/** Adresse validée à l'instant : message de succès. */
	readonly justVerified = signal(false);
	/** Nouveau code envoyé à la demande de l'utilisateur. */
	readonly resent = signal(false);
	readonly email = new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.pattern(EMAIL_ADDRESS_PATTERN)]});
	readonly code = new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.pattern(/^\d{6}$/)]});
	private readonly emailInput = viewChild<ElementRef<HTMLInputElement>>('emailInput');
	private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');
	private readonly service = inject(UserMailService);

	constructor() {
		// Le champ de l'étape affichée reçoit le focus.
		effect(() => this.emailInput()?.nativeElement.focus());
		effect(() => this.codeInput()?.nativeElement.focus());
		this.load();
	}

	load(): void {
		this.step.set('loading');
		this.request(
			this.service.status(),
			status => this.show(status),
			() => this.step.set('error')
		);
	}

	changeAddress(): void {
		this.email.reset(this.status()?.email ?? '');
		this.errorKey.set(null);
		this.justVerified.set(false);
		this.step.set('address');
	}

	sendCode(): void {
		if (this.busy()) return;
		this.email.setValue(this.email.value.trim());
		if (this.email.invalid) {
			this.email.markAsTouched();
			return;
		}
		this.request(this.service.requestCode(this.email.value), status => {
			this.code.reset();
			this.show(status);
		});
	}

	resend(): void {
		const email = this.status()?.email;
		if (this.busy() || !email) return;
		this.request(this.service.requestCode(email), status => {
			// L'ancien code n'est plus valable : ne pas le resoumettre (essai perdu).
			this.code.reset();
			this.status.set(status);
			this.resent.set(true);
		});
	}

	verify(): void {
		if (this.busy()) return;
		if (this.code.invalid) {
			this.code.markAsTouched();
			return;
		}
		this.request(this.service.verify(this.code.value), status => {
			this.justVerified.set(status.verified);
			this.show(status);
		});
	}

	private show(status: UserEmailStatus): void {
		this.status.set(status);
		if (status.verified) {
			this.step.set('verified');
		} else if (status.pending) {
			this.step.set('code');
		} else {
			this.email.reset(status.email ?? '');
			this.step.set('address');
		}
	}

	private request(request: Observable<UserEmailStatus>, next: (status: UserEmailStatus) => void, failed?: () => void): void {
		this.busy.set(true);
		this.errorKey.set(null);
		this.resent.set(false);
		request.pipe(finalize(() => this.busy.set(false))).subscribe({
			next,
			error: (error: unknown) => {
				this.errorKey.set(userEmailErrorKey(error));
				failed?.();
			}
		});
	}
}
