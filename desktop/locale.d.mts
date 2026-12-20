export type Language = 'zh-CN' | 'zh-TW' | 'en'
export function setLanguage(value: Language): void
export function getLanguage(): Language
export function tr(
  key: string | null | undefined,
  values?: Record<string, number | string | undefined>,
): string
export function describe(message?: string): string
