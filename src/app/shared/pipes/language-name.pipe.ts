import {Pipe, PipeTransform} from '@angular/core';
import {languageName} from '../utils/language-name';

/** Nom d'une langue (code ISO 639-1) dans la langue `locale` (langue de l'interface : `injectCurrentLang()`). */
@Pipe({name: 'languageName'})
export class LanguageNamePipe implements PipeTransform {
	transform(code: string, locale: string): string {
		return languageName(code, locale);
	}
}
