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
	/** Clic en cours, commencé dans la saisie ou hors d'elle : la fermeture attend sa fin pour ne pas avaler le clic extérieur. */
	private pointerDown: 'inside' | 'outside' | null = null;
	private readonly host: HTMLElement = inject(ElementRef).nativeElement;
	private readonly input = viewChild<ElementRef<HTMLInputElement>>('navsInput');
	private request?: Subscription;
	private submitted = false;
	private dismissTimer?: ReturnType<typeof setTimeout>;

	constructor() {
		this.store.openError.set(null);
		afterNextRender(() => this.input()?.nativeElement.focus());
		// Phase de capture : les clics dont la propagation est stoppée (ex. Renommer, Supprimer) sont aussi vus.
		const trackPointer = (event: Event): void => this.trackPointer(event);
		const dismissOnClick = (event: Event): void => this.dismissOnClick(event);
		document.addEventListener('pointerdown', trackPointer, true);
		document.addEventListener('click', dismissOnClick, true);
		inject(DestroyRef).onDestroy(() => {
			this.request?.unsubscribe();
			clearTimeout(this.dismissTimer);
			document.removeEventListener('pointerdown', trackPointer, true);
			document.removeEventListener('click', dismissOnClick, true);
		});
	}

	cancel(event?: Event): void {
		event?.stopPropagation();
		this.closed.emit('cancelled');
	}

	/** Focus parti hors du formulaire au clavier (pas vers une autre fenêtre) : la saisie se referme, sauf pendant l'ouverture. */
	dismiss(event: FocusEvent): void {
		const next = event.relatedTarget as Node | null;
		if (this.pointerDown || !document.hasFocus() || (next && this.host.contains(next))) return;
		this.dismissIfIdle();
	}

	submit(event: Event): void {
		event.preventDefault();
		this.submitted = true;
		if (this.navsCtrl.invalid || this.store.opening()) return;
		this.request = this.store.open(formatNavs(this.navsCtrl.value.trim()), () => this.closed.emit('opened'));
	}

	private trackPointer(event: Event): void {
		this.pointerDown = this.host.contains(event.target as Node) ? 'inside' : 'outside';
	}

	/** Clic extérieur : la saisie se referme une fois le clic traité par sa cible. */
	private dismissOnClick(event: Event): void {
		const started = this.pointerDown;
		this.pointerDown = null;
		if (started === 'outside' && !this.host.contains(event.target as Node)) this.dismissTimer = setTimeout(() => this.dismissIfIdle());
	}

	private dismissIfIdle(): void {
		if (!this.store.opening()) this.closed.emit('dismissed');
	}
}
