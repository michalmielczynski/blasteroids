import { en, type Translations } from './en'
import { pl } from './pl'
import { de } from './de'
import { fr } from './fr'

export type SupportedLocale = 'en' | 'pl' | 'de' | 'fr'

export const translations: Record<SupportedLocale, Translations> = {
  en,
  pl,
  de,
  fr,
}

export { type Translations } from './en'
