import type { Config } from "./config.js";
import { TelegramNotifier } from "./notifiers/telegram.js";
import { NoticeService } from "./service.js";
import { DemoSource } from "./sources/demo.js";
import { LibrusSource } from "./sources/librus.js";
import { StateStore } from "./store.js";
import { ClaudeRelevanceChecker } from "./relevance.js";
import { ClaudeTranslator } from "./translator.js";

/** Wires the service from the configuration. */
export function createService(config: Config): NoticeService {
  const source =
    config.source.type === "librus"
      ? new LibrusSource({ login: config.source.login, password: config.source.password })
      : new DemoSource(config.source.file, config.source.messagesFile);

  const translator = config.claude.apiKeyPresent
    ? new ClaudeTranslator({ model: config.claude.model, effort: config.claude.effort })
    : null;

  const notifier = config.telegram
    ? new TelegramNotifier({ botToken: config.telegram.botToken, chatId: config.telegram.chatId })
    : null;

  return new NoticeService({
    source,
    translator,
    notifier,
    store: new StateStore(config.stateFile),
    model: config.claude.model,
    maxAgeDays: config.notify.maxAgeDays,
    relevance:
      config.childClass && config.claude.apiKeyPresent
        ? {
            childClass: config.childClass,
            checker: new ClaudeRelevanceChecker({
              childClass: config.childClass,
              model: config.claude.model,
              effort: config.claude.effort,
            }),
          }
        : null,
  });
}
