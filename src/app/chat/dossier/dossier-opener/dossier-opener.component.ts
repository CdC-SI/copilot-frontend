import {ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, output, viewChild} from '@angular/core';
import {AbstractControl, FormControl, ReactiveFormsModule, ValidationErrors, Validators} from '@angular/forms';
import {MatButton} from '@angular/material/button';
import {MatError, MatFormField, MatLabel} from '@angular/material/form-field';
import {MatInput} from '@angular/material/input';
import {TranslatePipe} from '@ngx-translate/core';
import {formatNavs, isValidNavs} from '../../../shared/utils/navs';
import {DossierStore} from '../dossier.store';

const navsValidator = (control: AbstractControl<string>): ValidationErrors | null => (isValidNavs(control.value ?? '') ? null : {navs: true});

/**
 * Saisie du NAVS pour ouvrir un dossier dans une nouvelle conversation. `closed` : annulation (bouton, Échap) ou dossier
 * ouvert. Refermée avant la réponse du backend, elle abandonne l'ouverture qu'elle a demandée.
 */
@Component({
	selector: 'zco-dossier-opener',
	templateUrl: './dossier-opener.component.html',
	styleUrl: './dossier-opener.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [ReactiveFormsModule, MatButton, MatFormField, MatLabel, MatError, MatInput, TranslatePipe]
})
export class DossierOpenerComponent {
	readonly closed = output<'cancelled' | 'opened'>();
	readonly navsCtrl = new FormControl('', {nonNullable: true, validators: [Validators.required, navsValidator]});
	protected readonly store = inject(DossierStore);
	private readonly input = viewChild<ElementRef<HTMLInputElement>>('navsInput');
	private submitted = false;

	constructor() {
		this.store.openError.set(null);
		afterNextRender(() => this.input()?.nativeElement.focus());
		inject(DestroyRef).onDestroy(() => {
			if (this.submitted && this.store.opening()) this.store.cancelOpening();
		});
	}

	cancel(event?: Event): void {
		event?.stopPropagation();
		this.closed.emit('cancelled');
	}

	submit(event: Event): void {
		event.preventDefault();
		this.navsCtrl.markAsTouched();
		if (this.navsCtrl.invalid || this.store.opening()) return;
		this.submitted = true;
		this.store.open(formatNavs(this.navsCtrl.value.trim()), () => this.closed.emit('opened'));
	}
}
