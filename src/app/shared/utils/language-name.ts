import {Signal, inject} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {TranslateService} from '@ngx-translate/core';
import {map} from 'rxjs';

/** Codes ISO 639-1 acceptés par le backend (`Locale.getISOLanguages()`), sans les anciens codes `in`, `iw`, `ji` et `mo`. */
export const ISO_639_1_CODES: readonly string[] = (
	'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj ' +
	'fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky ' +
	'la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru ' +
	'rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo ' +
	'za zh zu'
).split(' ');

/** Nom d'une langue (code ISO 639-1) dans la langue `locale`, avec une majuscule initiale ; à défaut, le code en majuscules. */
export function languageName(code: string, locale: string): string {
	try {
		const name = new Intl.DisplayNames([locale], {type: 'language', fallback: 'none'}).of(code);
		if (name) return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
	} catch {
		// Code ou langue d'interface invalide : repli sur le code.
	}
	return code.toUpperCase();
}

/** Langue courante de l'interface, mise à jour à chaque changement de langue (contexte d'injection requis). */
export function injectCurrentLang(): Signal<string> {
	const translate = inject(TranslateService);
	return toSignal(translate.onLangChange.pipe(map(event => event.lang)), {initialValue: translate.getCurrentLang()});
}
