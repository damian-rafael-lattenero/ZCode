// FORK CHANGE (writing-assist, 2026-12-16): merge feature messages for every locale.
import { WRITING_ASSIST_MESSAGES } from "@/writing-assist/messages.js";
import { WRITING_ASSIST_SAPLING_MESSAGES } from "@/writing-assist/saplingMessages.js";
import type { Locale } from "@zcode/shared";
import zhCN from "./locales/zh-CN.js";
import enUS from "./locales/en-US.js";
import jaJP from "./locales/ja-JP.js";
import ruRU from "./locales/ru-RU.js";
import koKR from "./locales/ko-KR.js";
import esES from "./locales/es-ES.js";
import ptBR from "./locales/pt-BR.js";
import idID from "./locales/id-ID.js";
import hiIN from "./locales/hi-IN.js";
import trTR from "./locales/tr-TR.js";

/**
 * 语言 → 翻译消息映射。IntlProvider 与 ErrorBoundary 共用这一份。
 * 中英以外的文案表可能缺 key（例如官方版本安全校验文案只有中英），缺失时先回退 en-US，
 * 避免界面直接露出 key；中文表是完整的，不需要合并。
 */
export const LOCALE_MESSAGES: Record<Locale, Record<string, string>> = {
  "zh-CN": {
    ...zhCN,
    ...WRITING_ASSIST_MESSAGES["zh-CN"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["zh-CN"],
  },
  "en-US": {
    ...enUS,
    ...WRITING_ASSIST_MESSAGES["en-US"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["en-US"],
  },
  "ja-JP": {
    ...enUS,
    ...jaJP,
    ...WRITING_ASSIST_MESSAGES["ja-JP"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["ja-JP"],
  },
  "ko-KR": {
    ...enUS,
    ...koKR,
    ...WRITING_ASSIST_MESSAGES["ko-KR"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["ko-KR"],
  },
  "es-ES": {
    ...enUS,
    ...esES,
    ...WRITING_ASSIST_MESSAGES["es-ES"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["es-ES"],
  },
  "pt-BR": {
    ...enUS,
    ...ptBR,
    ...WRITING_ASSIST_MESSAGES["pt-BR"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["pt-BR"],
  },
  "ru-RU": {
    ...enUS,
    ...ruRU,
    ...WRITING_ASSIST_MESSAGES["ru-RU"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["ru-RU"],
  },
  "id-ID": {
    ...enUS,
    ...idID,
    ...WRITING_ASSIST_MESSAGES["id-ID"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["id-ID"],
  },
  "hi-IN": {
    ...enUS,
    ...hiIN,
    ...WRITING_ASSIST_MESSAGES["hi-IN"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["hi-IN"],
  },
  "tr-TR": {
    ...enUS,
    ...trTR,
    ...WRITING_ASSIST_MESSAGES["tr-TR"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["tr-TR"],
  },
};
