import { translations, type SupportedLocale, type Translations } from '../locales'

/**
 * LocalizationManager - Manages application localization
 *
 * Features:
 * - Detects browser locale automatically
 * - Supports URL parameter override (?lang=xx)
 * - Provides type-safe translation access
 * - Falls back to English if unsupported locale
 */
export class LocalizationManager {
  private currentLocale: SupportedLocale
  private translations: Translations

  constructor() {
    this.currentLocale = this.detectLocale()
    this.translations = translations[this.currentLocale]
  }

  /**
   * Detects the user's locale from URL parameter or browser settings
   */
  private detectLocale(): SupportedLocale {
    // Check for URL parameter override (?lang=xx)
    const urlParams = new URLSearchParams(window.location.search)
    const urlLang = urlParams.get('lang')

    if (urlLang && this.isSupportedLocale(urlLang)) {
      console.log(`[i18n] Using locale from URL parameter: ${urlLang}`)
      return urlLang as SupportedLocale
    }

    // Check browser locale
    const browserLocale = navigator.language.toLowerCase()

    // Try exact match first (e.g., "en-US" -> "en")
    const primaryLang = browserLocale.split('-')[0]

    if (this.isSupportedLocale(primaryLang)) {
      console.log(`[i18n] Using browser locale: ${primaryLang}`)
      return primaryLang as SupportedLocale
    }

    // Fall back to English
    console.log(`[i18n] Unsupported locale "${browserLocale}", falling back to English`)
    return 'en'
  }

  /**
   * Type guard to check if a string is a supported locale
   */
  private isSupportedLocale(locale: string): locale is SupportedLocale {
    return ['en', 'pl', 'de', 'fr'].includes(locale)
  }

  /**
   * Get the current locale code
   */
  public getLocale(): SupportedLocale {
    return this.currentLocale
  }

  /**
   * Get the current translations object
   */
  public getTranslations(): Translations {
    return this.translations
  }

  /**
   * Change the current locale (useful for testing)
   */
  public setLocale(locale: SupportedLocale): void {
    this.currentLocale = locale
    this.translations = translations[locale]
    console.log(`[i18n] Locale changed to: ${locale}`)
  }

  /**
   * Get a translation by nested key path (convenience method)
   * Example: t('hud.score') returns 'SCORE' for English
   */
  public t(keyPath: string): string {
    const keys = keyPath.split('.')
    let value: any = this.translations

    for (const key of keys) {
      if (value && typeof value === 'object' && key in value) {
        value = value[key]
      } else {
        console.warn(`[i18n] Missing translation key: ${keyPath}`)
        return keyPath // Return key path as fallback
      }
    }

    return typeof value === 'string' ? value : keyPath
  }

  /**
   * Get locale name in native language
   */
  public getLocaleName(): string {
    const names: Record<SupportedLocale, string> = {
      en: 'English',
      pl: 'Polski',
      de: 'Deutsch',
      fr: 'Français',
    }
    return names[this.currentLocale]
  }

  /**
   * Get all supported locales
   */
  public getSupportedLocales(): SupportedLocale[] {
    return ['en', 'pl', 'de', 'fr']
  }
}
