import {ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, output, viewChild} from '@angular/core';
import {Subscription} from 'rxjs';
import {AbstractControl, FormControl, ReactiveFormsModule, ValidationErrors, Validators} from '@angular/forms';
import {MatButton} from '@angular/material/button';
import {MatError, MatFormField, MatLabel} from '@angular/material/form-field';
import {ErrorStateMatcher} from '@angular/material/core';
import {MatInput} from '@angular/material/input';
import {TranslatePipe} from '@ngx-translate/core';
import {formatNavs, isValidNavs} from '../../../shared/utils/navs';
import {DossierStore} from '../dossier.store';

const navsValidator = (control: AbstractControl<string>): ValidationErrors | null => (isValidNavs(control.value ?? '') ? null : {navs: true});

/**
 * Saisie du NAVS pour ouvrir un dossier dans une nouvelle conversation. `closed` : annulation (bouton, Échap), focus
 * parti hors de la saisie (`dismissed`) ou dossier ouvert. Refermée avant la réponse du backend, elle abandonne
 * l'ouverture qu'elle a demandée. Le NAVS invalide n'est signalé qu'après une tentative d'ouverture.
 */
@Component({
	selector: 'zco-dossier-opener',
	templateUrl: './dossier-opener.component.html',
	styleUrl: './dossier-opener.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [ReactiveFormsModule, MatButton, MatFormField, MatLabel, MatError, MatInput, TranslatePipe]
})
export class DossierOpenerComponent {
	readonly closed = output<'cancelled' | 'dismissed' | 'opened'>();
	readonly navsCtrl = new FormControl('', {nonNullable: true, validators: [Validators.required, navsValidator]});
	protected readonly store = inject(DossierStore);
	protected readonly errorMatcher: ErrorStateMatcher = {isErrorState: control => !!control?.invalid && this.submitted};
	private readonly input = viewChild<ElementRef<HTMLInputElement>>('navsInput');
	private request?: Subscription;
	private submitted = false;

	constructor() {
		this.store.openError.set(null);
		afterNextRender(() => this.input()?.nativeElement.focus());
		inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
	}

	cancel(event?: Event): void {
		event?.stopPropagation();
		this.closed.emit('cancelled');
	}

	/** Focus parti hors du formulaire (pas vers une autre fenêtre) : la saisie se referme, sauf pendant l'ouverture. */
	dismiss(event: FocusEvent): void {
		const next = event.relatedTarget as Node | null;
		const form = event.currentTarget as HTMLElement;
		if (this.store.opening() || !document.hasFocus() || (next && form.contains(next))) return;
		this.closed.emit('dismissed');
	}

	submit(event: Event): void {
		event.preventDefault();
		this.submitted = true;
		if (this.navsCtrl.invalid || this.store.opening()) return;
		this.request = this.store.open(formatNavs(this.navsCtrl.value.trim()), () => this.closed.emit('opened'));
	}
}
