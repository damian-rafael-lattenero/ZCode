// FORK CHANGE (writing-assist, 2026-12-16): merge feature messages for every locale.
import { WRITING_ASSIST_MESSAGES } from "@/writing-assist/messages.js";
import { WRITING_ASSIST_SAPLING_MESSAGES } from "@/writing-assist/saplingMessages.js";
import type { Locale } from "@zcode/shared";
import zhCN from "./locales/zh-CN.js";
import enUS from "./locales/en-US.js";
import jaJP from "./locales/ja-JP.js";
import ruRU from "./locales/ru-RU.js";
import koKR from "./locales/ko-KR.js";

/**
 * 语言 → 翻译消息映射。IntlProvider 与 ErrorBoundary 共用这一份。
 * 日/俄/韩文案表可能缺 key（例如官方版本安全校验文案只有中英），缺失时先回退 en-US，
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
  "ru-RU": {
    ...enUS,
    ...ruRU,
    ...WRITING_ASSIST_MESSAGES["ru-RU"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["ru-RU"],
  },
  "ko-KR": {
    ...enUS,
    ...koKR,
    ...WRITING_ASSIST_MESSAGES["ko-KR"],
    ...WRITING_ASSIST_SAPLING_MESSAGES["ko-KR"],
  },
};
