import type { Entries } from "./entry";

/**
 * Process tasks: the Goal, Flow, Steps-with-screenshots and Review blocks on
 * the task page, the three sign-offs of a review, and the library page an
 * approved process leaves behind.
 *
 * Russian note: "PM" and "CEO" are kept in Latin, as the team says them. A
 * sign-off is named as a noun phrase ("Согласование схемы"), so the same
 * words read right whether it has been given or is still waited on.
 */
export const process = {
  "process.actor.CLIENT": ["Client", "Клиент"],
  "process.actor.SUPPLIER": ["Supplier", "Поставщик"],
  "process.actor.ADMIN": ["Admin", "Администратор"],
  "process.actor.SYSTEM": ["System", "Система"],

  // -- People
  "process.pmReviewer": ["PM reviewer", "Ревьюер (PM)"],
  "process.ceo": ["Final approval", "Итоговое одобрение"],
  "process.ceo.hint": [
    "Set for the whole workspace, in Settings.",
    "Задаётся для всего пространства — в настройках.",
  ],
  "process.ceo.workspaceWide": [
    "Set for every process in this workspace.",
    "Задаётся для всех процессов пространства.",
  ],
  "process.reviewer.workspaceDefault": ["The workspace's reviewer", "Ревьюер пространства"],
  "process.switch": ["Process", "Процесс"],
  "process.switch.hint": [
    "Adds a goal, a flow, steps with screenshots and a review to this task. Its status stays as it is.",
    "Добавляет к задаче цель, схему, шаги со скриншотами и ревью. Статус задачи не меняется.",
  ],
  "process.switch.bySection": [
    "Every task in “{section}” is a process. That is changed in the section's settings.",
    "В разделе «{section}» каждая задача — процесс. Это меняется в настройках раздела.",
  ],
  "process.switch.locked": [
    "Only the task's assignee and the PM reviewer can switch this off.",
    "Отключить может только исполнитель задачи или PM-ревьюер.",
  ],
  "process.reviewer.unset": ["Not set", "Не назначен"],

  // -- Commenting on a block
  "process.commentOn": ["Comment on {block}", "Комментарий к блоку «{block}»"],
  "process.commentOnStep": ["Comment on this step", "Комментарий к этому шагу"],
  "process.commentPrefix": ["On “{block}”: ", "К блоку «{block}»: "],

  // -- Goal
  "process.goal": ["Goal", "Цель"],
  "process.goal.placeholder": [
    "Two or three lines: what we solve, and why.",
    "Две-три строки: что решаем и зачем.",
  ],
  "process.goal.empty": ["No goal written yet.", "Цель пока не описана."],

  // -- Flow
  "process.flow": ["Flow", "Схема"],
  "process.flow.viewerLabel": ["The flow of this process", "Схема этого процесса"],
  "process.flow.boxes.one": ["{count} box", "{count} блок"],
  "process.flow.boxes.few": ["{count} boxes", "{count} блока"],
  "process.flow.boxes.many": ["{count} boxes", "{count} блоков"],
  "process.flow.boxes.other": ["{count} boxes", "{count} блока"],
  "process.flow.openStep": ["Open step {number}: {label}", "Открыть шаг {number}: {label}"],
  "process.flow.hint": [
    "Click a box to jump to its step and screenshots below.",
    "Нажмите на блок, чтобы перейти к его шагу и скриншотам ниже.",
  ],
  "process.flow.hintUntied": [
    "Tie each step below to a box, and clicking the box will open it.",
    "Привяжите каждый шаг ниже к блоку — и по нажатию на блок он откроется.",
  ],
  "process.flow.blank": [
    "This flowchart has no boxes yet. Open it to draw the flow.",
    "В этой блок-схеме пока нет блоков. Откройте её, чтобы нарисовать схему.",
  ],
  "process.flow.untied.one": ["{count} step has no box", "{count} шаг без блока"],
  "process.flow.untied.few": ["{count} steps have no box", "{count} шага без блока"],
  "process.flow.untied.many": ["{count} steps have no box", "{count} шагов без блока"],
  "process.flow.untied.other": ["{count} steps have no box", "{count} шага без блока"],
  "process.flow.empty": [
    "No flow yet. Add the steps, then draw the flow from them — or pick a flowchart you already have.",
    "Схемы пока нет. Добавьте шаги и нарисуйте схему по ним — или выберите готовую блок-схему.",
  ],
  "process.flow.draw": ["Draw it from the steps", "Нарисовать по шагам"],
  "process.flow.drawing": ["Drawing…", "Рисуем…"],
  "process.flow.drawHint": [
    "Makes a box for every step, in order, and ties each step to its box.",
    "Создаст блок для каждого шага по порядку и привяжет шаги к блокам.",
  ],
  "process.flow.drawNeedsSteps": ["Add at least one step first.", "Сначала добавьте хотя бы один шаг."],
  "process.flow.drawFailed": ["Could not draw the flow", "Не удалось нарисовать схему"],
  "process.flow.useExisting": ["Use an existing flowchart", "Выбрать готовую блок-схему"],
  "process.flow.swap": ["Change", "Заменить"],
  "process.flow.pick": ["Flowcharts in this workspace", "Блок-схемы пространства"],
  "process.flow.noneToPick": ["There are no flowcharts yet.", "Блок-схем пока нет."],
  "process.flow.detach": ["Remove the flow from this task", "Убрать схему из задачи"],
  "process.flow.edit": ["Edit flow", "Изменить схему"],
  "process.flow.backToTask": ["Back to the task", "Назад к задаче"],

  // -- Steps
  "process.steps": ["Steps", "Шаги"],
  "process.steps.heading": ["Steps with screenshots", "Шаги со скриншотами"],
  "process.steps.empty": [
    "No steps yet. Add the first thing that happens.",
    "Шагов пока нет. Добавьте первое, что происходит.",
  ],
  "process.steps.note": [
    "Each step keeps its own screenshots, in order.",
    "У каждого шага свои скриншоты, по порядку.",
  ],
  "process.steps.add": ["Add a step", "Добавить шаг"],
  "process.steps.addPlaceholder": [
    "What happens next? Paste a list to add several.",
    "Что происходит дальше? Вставьте список, чтобы добавить несколько.",
  ],
  "process.steps.stepNumber": ["Step {number}", "Шаг {number}"],
  "process.steps.showInFlow": ["Show this step in the flow", "Показать этот шаг на схеме"],
  "process.steps.noBox": ["Not tied to a box in the flow yet", "Ещё не привязан к блоку на схеме"],
  "process.steps.actor": ["Who does it", "Кто выполняет"],
  "process.steps.actorFor": ["Who does “{title}”", "Кто выполняет «{title}»"],
  "process.steps.actorUnset": ["Who does it?", "Кто выполняет?"],
  "process.steps.actorNone": ["Nobody in particular", "Никто конкретно"],
  "process.steps.checkedBy": ["{name} checks it", "Проверяет {name}"],
  "process.steps.checkedByNobody": ["Nobody is set to check it", "Проверяющий не назначен"],
  "process.steps.checker": ["Who checks it", "Кто проверяет"],
  "process.steps.box": ["Box in the flow", "Блок на схеме"],
  "process.steps.boxNone": ["No box", "Без блока"],
  "process.steps.boxNoFlow": ["Draw or pick a flow first.", "Сначала нарисуйте или выберите схему."],
  "process.steps.actionsFor": ["Actions for “{title}”", "Действия: «{title}»"],
  "process.steps.moveUp": ["Move up", "Выше"],
  "process.steps.moveDown": ["Move down", "Ниже"],
  "process.steps.delete": ["Delete step and its screenshots", "Удалить шаг и его скриншоты"],
  "process.steps.commentRef": ["Step {number} · {title}", "Шаг {number} · {title}"],

  // -- Screenshots
  "process.shots.add": ["Add screenshot", "Добавить скриншот"],
  "process.shots.addMock": ["Add mock", "Добавить макет"],
  "process.shots.none": ["No screenshots yet.", "Скриншотов пока нет."],
  "process.shots.kind": ["What this image is", "Что это за изображение"],
  "process.shots.kind.MOCK": ["Mock", "Макет"],
  "process.shots.kind.REAL": ["Real", "Реальный"],
  "process.shots.open": ["Step {step}, screenshot {index}", "Шаг {step}, скриншот {index}"],
  "process.shots.untitled": ["Screenshot {index}", "Скриншот {index}"],
  "process.shots.countInStep": [
    "Step {step} · {index} of {total}",
    "Шаг {step} · {index} из {total}",
  ],
  "process.shots.caption": ["Caption", "Подпись"],
  "process.shots.captionPlaceholder": ["What this screen shows…", "Что на этом экране…"],
  "process.shots.edit": ["Edit this screenshot", "Изменить этот скриншот"],
  "process.shots.delete": ["Delete this screenshot", "Удалить этот скриншот"],
  "process.shots.previous": ["Previous screenshot", "Предыдущий скриншот"],
  "process.shots.next": ["Next screenshot", "Следующий скриншот"],
  "process.shots.uploadFailed": ["Could not add that screenshot", "Не удалось добавить скриншот"],
  "process.shots.notImage": [
    "{name} is not an image. Screenshots are PNG, JPEG, GIF, WebP or AVIF.",
    "{name} — не изображение. Скриншоты — это PNG, JPEG, GIF, WebP или AVIF.",
  ],
  "process.shots.full": [
    "A step holds at most {max} screenshots.",
    "У шага может быть не больше {max} скриншотов.",
  ],

  // -- Review
  "process.review": ["Review", "Ревью"],
  "process.signOff.FLOW": ["Flow agreement", "Согласование схемы"],
  "process.signOff.BUILD": ["Build review", "Проверка сборки"],
  "process.signOff.RESULT": ["Final approval", "Итоговое одобрение"],
  "process.review.by": ["{name}, {when}", "{name}, {when}"],
  "process.review.someone": ["someone who has since left", "участник, которого уже нет в пространстве"],
  "process.review.waitingFor": ["waiting for {name}", "ожидает: {name}"],
  "process.review.nobodySet": ["nobody is set", "никто не назначен"],

  "process.review.waitingOn.FLOW": [
    "Waiting for {name} to agree the flow.",
    "Ожидает согласования схемы: {name}.",
  ],
  "process.review.waitingOn.BUILD": [
    "Waiting for {name} to review the build.",
    "Ожидает проверки сборки: {name}.",
  ],
  "process.review.waitingOn.RESULT": [
    "Waiting for {name} to give the final approval.",
    "Ожидает итогового одобрения: {name}.",
  ],
  "process.review.done": [
    "Approved. If the flow changes, the review starts again.",
    "Одобрено. Если схема изменится, ревью начнётся заново.",
  ],
  "process.review.notReadyNote": [
    "The review starts once that is added. Nothing has to be sent.",
    "Ревью начнётся, как только это будет добавлено. Отправлять ничего не нужно.",
  ],
  "process.review.needs.FLOW": [
    "To get the flow agreed, add: {list}.",
    "Чтобы согласовать схему, добавьте: {list}.",
  ],
  "process.review.needs.BUILD": [
    "To get the build reviewed, add: {list}.",
    "Чтобы сборку можно было проверить, добавьте: {list}.",
  ],
  "process.review.needs.RESULT": [
    "To get the final approval, add: {list}.",
    "Чтобы получить итоговое одобрение, добавьте: {list}.",
  ],
  "process.review.gap.goal": ["a goal", "цель"],
  "process.review.gap.flow": ["a flow", "схему"],
  "process.review.gap.steps": ["at least one step", "хотя бы один шаг"],
  "process.review.gap.pm": ["a PM reviewer", "PM-ревьюера"],
  "process.review.gap.ceo": [
    "someone to give the final approval",
    "того, кто даёт итоговое одобрение",
  ],
  "process.review.gap.realScreenshots.one": [
    "a real screenshot for {count} step",
    "реальный скриншот для {count} шага",
  ],
  "process.review.gap.realScreenshots.few": [
    "a real screenshot for {count} steps",
    "реальный скриншот для {count} шагов",
  ],
  "process.review.gap.realScreenshots.many": [
    "a real screenshot for {count} steps",
    "реальный скриншот для {count} шагов",
  ],
  "process.review.gap.realScreenshots.other": [
    "a real screenshot for {count} steps",
    "реальный скриншот для {count} шага",
  ],
  "process.action.APPROVE_FLOW": ["Agree the flow", "Согласовать схему"],
  "process.action.APPROVE_BUILD": ["Approve the build", "Принять сборку"],
  "process.action.APPROVE_RESULT": ["Give the final approval", "Дать итоговое одобрение"],
  "process.action.WITHDRAW": ["Withdraw my sign-off", "Отозвать согласование"],

  "process.review.reason": ["Why it is withdrawn", "Почему отозвано"],
  "process.review.reasonOptional": [
    "Why? Optional, posted in the discussion.",
    "Почему? Необязательно, публикуется в обсуждении.",
  ],
  "process.review.failed": ["Could not save the review", "Не удалось сохранить ревью"],
  "process.review.approvedToast": [
    "Approved. A page for the team is saved in the library.",
    "Одобрено. Страница для команды сохранена в библиотеке.",
  ],
  "process.review.page": ["Read the page saved in the library", "Открыть страницу в библиотеке"],
  "process.review.pageOutdated": [
    "The library page still shows the last approved version",
    "В библиотеке пока показана последняя одобренная версия",
  ],

  // -- The library page a finished process leaves behind
  "process.page.approved": ["Approved by {name} on {date}.", "Одобрено: {name}, {date}."],
  "process.page.builtBy": ["Built by {name}.", "Сборка: {name}."],
  "process.page.reviewedBy": ["Reviewed by {name}.", "Ревью: {name}."],

  "knowledge.fromProcess.note": [
    "Saved from a process when it was approved. It is read here and changed in the task: when the process is approved again, this page is rewritten and the earlier version is kept.",
    "Сохранено из процесса в момент одобрения. Здесь её читают, а меняют — в задаче: при повторном одобрении страница перепишется, а прежняя версия сохранится.",
  ],
  "knowledge.fromProcess.earlier": [
    "You are reading the version approved on {date}. It has since been replaced.",
    "Вы читаете версию, одобренную {date}. С тех пор её заменили.",
  ],
  "knowledge.fromProcess.openTask": ["Open the task", "Открыть задачу"],
  "knowledge.version.menu": ["Versions of this page", "Версии страницы"],
  "knowledge.version.current": ["Current version", "Текущая версия"],
  "knowledge.version.earlier": ["Earlier version", "Прежняя версия"],
  "knowledge.version.currentSince": ["Current, since {date}", "Текущая, с {date}"],
  "knowledge.version.from": ["Approved {date}", "Одобрена {date}"],
  "knowledge.version.loadFailed": ["Could not open that version", "Не удалось открыть эту версию"],

  // -- Section settings
  "spaces.process.badge": ["Process section", "Раздел процессов"],
  "spaces.process.label": ["Process section", "Раздел процессов"],
  "spaces.process.hint": [
    "Every task filed here is a process: a goal, a flow, steps with screenshots and a review. Statuses work as everywhere else. A single task in any section can be made a process on its own page.",
    "Каждая задача здесь — процесс: с целью, схемой, шагами со скриншотами и ревью. Статусы работают как обычно. Отдельную задачу в любом разделе можно сделать процессом в ней самой.",
  ],

  // -- Workspace settings
  "settings.review.title": ["Process review", "Ревью процессов"],
  "settings.review.description": [
    "Who signs off a task that is a process. Any task can be one, in any section: switch “Process” on in the task.",
    "Кто согласует задачи-процессы. Процессом может стать любая задача в любом разделе — включите «Процесс» в самой задаче.",
  ],
  "settings.review.pmHint": [
    "Agrees the flow and reviews the build, unless a task names someone else.",
    "Согласует схему и проверяет сборку, если в задаче не назначен другой.",
  ],
  "settings.review.ceoHint": [
    "Gives the final approval, which saves the process to the library.",
    "Даёт итоговое одобрение — после него процесс сохраняется в библиотеку.",
  ],
  "settings.review.saved": ["Reviewer saved", "Ревьюер сохранён"],
  "settings.review.saveFailed": ["Could not save the reviewer", "Не удалось сохранить ревьюера"],

  // -- Header alerts
  "alerts.processReview.title.one": [
    "{count} process is waiting for your sign-off",
    "{count} процесс ждёт вашего согласования",
  ],
  "alerts.processReview.title.few": [
    "{count} processes are waiting for your sign-off",
    "{count} процесса ждут вашего согласования",
  ],
  "alerts.processReview.title.many": [
    "{count} processes are waiting for your sign-off",
    "{count} процессов ждут вашего согласования",
  ],
  "alerts.processReview.title.other": [
    "{count} processes are waiting for your sign-off",
    "{count} процесса ждут вашего согласования",
  ],
  "alerts.processReview.detail": [
    "Everything it needs is there. Open it to review.",
    "Всё нужное уже добавлено. Откройте, чтобы проверить.",
  ],

  // -- What the rules say when they say no
  "errors.process.notProcess": [
    "That task is not a process. Switch “Process” on in the task first.",
    "Эта задача — не процесс. Сначала включите «Процесс» в самой задаче.",
  ],
  "errors.process.editNotAllowed": [
    "Only the task's assignee and the PM reviewer can change a process. You can still comment on any block.",
    "Менять процесс могут только исполнитель задачи и PM-ревьюер. Комментировать любой блок по-прежнему можно.",
  ],
  "errors.process.wrongStage": [
    "That is not the sign-off this review is waiting on. Reload to see where it stands.",
    "Ревью сейчас ждёт другого согласования. Обновите страницу, чтобы увидеть, на чём оно остановилось.",
  ],
  "errors.process.notPm": [
    "Only the PM reviewer, {name}, can do that.",
    "Это может сделать только PM-ревьюер: {name}.",
  ],
  "errors.process.noPm": [
    "This process has no PM reviewer yet. Choose one on the task, or set the workspace's in Settings.",
    "У процесса пока нет PM-ревьюера. Выберите его в задаче или задайте для пространства в настройках.",
  ],
  "errors.process.notCeo": [
    "Only {name} can give the final approval.",
    "Итоговое одобрение может дать только {name}.",
  ],
  "errors.process.noCeo": [
    "Nobody is set to give the final approval yet. An administrator chooses them in Settings.",
    "Пока некому дать итоговое одобрение. Администратор назначает его в настройках.",
  ],
  "errors.process.needsGoal": [
    "Write the goal first: two or three lines on what this solves and why.",
    "Сначала опишите цель: две-три строки о том, что решаем и зачем.",
  ],
  "errors.process.needsFlow": [
    "There is no flow to review yet. Draw it from the steps, or pick a flowchart.",
    "Согласовывать пока нечего: схемы нет. Нарисуйте её по шагам или выберите блок-схему.",
  ],
  "errors.process.needsSteps": [
    "Add at least one step first.",
    "Сначала добавьте хотя бы один шаг.",
  ],
  "errors.process.needsRealScreenshots.one": [
    "{count} step still needs a real screenshot before the build can be signed off.",
    "{count} шагу ещё нужен реальный скриншот, прежде чем сборку можно принять.",
  ],
  "errors.process.needsRealScreenshots.few": [
    "{count} steps still need a real screenshot before the build can be signed off.",
    "{count} шагам ещё нужен реальный скриншот, прежде чем сборку можно принять.",
  ],
  "errors.process.needsRealScreenshots.many": [
    "{count} steps still need a real screenshot before the build can be signed off.",
    "{count} шагам ещё нужен реальный скриншот, прежде чем сборку можно принять.",
  ],
  "errors.process.needsRealScreenshots.other": [
    "{count} steps still need a real screenshot before the build can be signed off.",
    "{count} шага ещё нужен реальный скриншот, прежде чем сборку можно принять.",
  ],
  "errors.process.nothingToWithdraw": [
    "There is no sign-off of yours to withdraw.",
    "Отзывать нечего: согласований пока нет.",
  ],
  "errors.process.flowLocked": [
    "This is the flow of “{title}”. Only that task's assignee and PM reviewer can change it.",
    "Это схема процесса «{title}». Менять её могут только исполнитель и PM-ревьюер этой задачи.",
  ],
  "errors.process.boxGone": [
    "That box is no longer in the flow.",
    "Этого блока больше нет на схеме.",
  ],
  "errors.process.goalTooLong": [
    "That goal is too long. Keep it to a few lines; the details go in the steps.",
    "Цель слишком длинная. Оставьте несколько строк, а детали — в шагах.",
  ],
  "errors.screenshot.gone": [
    "That screenshot no longer exists.",
    "Этого скриншота больше нет.",
  ],
  "errors.screenshot.invalid": [
    "That change to the screenshot is not valid.",
    "Изменение скриншота заполнено неверно.",
  ],
  "errors.screenshot.notImage": [
    "A screenshot has to be an image: PNG, JPEG, GIF, WebP or AVIF.",
    "Скриншот должен быть изображением: PNG, JPEG, GIF, WebP или AVIF.",
  ],
  "errors.screenshot.tooMany": [
    "A step holds at most {max} screenshots.",
    "У шага может быть не больше {max} скриншотов.",
  ],
  "errors.page.fromProcess": [
    "This page was saved from a process and is read-only. Change the process in its task; the page updates when it is approved again.",
    "Страница сохранена из процесса и доступна только для чтения. Меняйте процесс в задаче — страница обновится при повторном одобрении.",
  ],
} satisfies Entries;
