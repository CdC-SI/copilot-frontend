import {DatePipe} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, inject} from '@angular/core';
import {CdkCopyToClipboard} from '@angular/cdk/clipboard';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {DossierStore} from '../dossier.store';

/** Bandeau du mode Dossier : identité de l'assuré, NAVS copiable, avertissements, actions sur le dossier. */
@Component({
	selector: 'zco-dossier-header',
	templateUrl: './dossier-header.component.html',
	styleUrl: './dossier-header.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [DatePipe, CdkCopyToClipboard, MatButton, MatIconButton, MatIcon, MatTooltip, TranslatePipe]
})
export class DossierHeaderComponent {
	readonly person = computed(() => {
		const person = this.store.person();
		return person.status === 'ready' ? person.value : null;
	});
	readonly age = computed(() => {
		const birthDate = this.person()?.birthDate;
		return birthDate ? ageOn(birthDate, new Date()) : null;
	});
	protected readonly store = inject(DossierStore);
	private readonly notification = inject(ObNotificationService);

	copied(success: boolean): void {
		if (success) this.notification.success('dossier.navs.copied');
	}
}

/** Âge révolu à la date donnée (`birthDate` : `YYYY-MM-DD`), `null` si la date est illisible. */
export function ageOn(birthDate: string, today: Date): number | null {
	const [year, month, day] = birthDate.split('-').map(Number);
	if (!year || !month || !day) return null;
	const birthdayPassed = today.getMonth() + 1 > month || (today.getMonth() + 1 === month && today.getDate() >= day);
	return today.getFullYear() - year - (birthdayPassed ? 0 : 1);
}
