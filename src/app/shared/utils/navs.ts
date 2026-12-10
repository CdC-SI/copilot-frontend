/** NAVS (13 chiffres commençant par 756, séparateurs `.`, espaces ou `-` tolérés). */
const NAVS = /^756\d{10}$/;
/** Candidat NAVS dans un texte libre, isolé des autres chiffres. */
const NAVS_IN_TEXT = /(?<!\d)756(?:[.\s-]?\d){10}(?!\d)/g;

/** Formate un numéro AVS au format `756.XXXX.XXXX.XX` ; toute autre valeur est rendue telle quelle. */
export function formatNavs(value: string): string {
	const digits = value.replace(/[.\s-]/g, '');
	if (!NAVS.test(digits)) return value;
	return `${digits.slice(0, 3)}.${digits.slice(3, 7)}.${digits.slice(7, 11)}.${digits.slice(11)}`;
}

/** NAVS valide : 13 chiffres commençant par 756 (séparateurs tolérés) dont le dernier est le chiffre de contrôle EAN-13. */
export function isValidNavs(value: string): boolean {
	const digits = value.replace(/[.\s-]/g, '');
	if (!NAVS.test(digits)) return false;
	const sum = [...digits.slice(0, 12)].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
	return (10 - (sum % 10)) % 10 === Number(digits[12]);
}

/** Premier NAVS valide du texte, formaté (`null` : aucun) ; un candidat invalide peut en masquer un valide qui commence en son sein. */
export function findNavs(text: string): string | null {
	const candidates = new RegExp(NAVS_IN_TEXT);
	for (let match = candidates.exec(text); match; match = candidates.exec(text)) {
		if (isValidNavs(match[0])) return formatNavs(match[0]);
		candidates.lastIndex = match.index + 1;
	}
	return null;
}
