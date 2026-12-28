/** Langue source dont la traduction a été testée et validée par des humains (F29, information des utilisateurs). */
export interface SourceLanguage {
	/** Code ISO 639-1 en minuscules (ex. `es`), identifiant. */
	code: string;
	/** Date de validation (`yyyy-MM-dd`). */
	validatedOn: string;
	remark?: string | null;
}

/** Modification d'une langue source validée (le code ne change pas). */
export type SourceLanguageChanges = Omit<SourceLanguage, 'code'>;
