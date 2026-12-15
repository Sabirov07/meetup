import type { Entries } from "./entry";

/**
 * Process tasks: the Goal, Flow, Steps-with-screenshots and Review blocks on
 * the task page, the gates a process moves through, and the library page a
 * finished one leaves behind.
 *
 * Russian note: "PM" and "CEO" are kept in Latin, as the team says them. A
 * stage is named as a noun phrase ("Ревью PM"), so it reads as a column
 * heading and as a pill alike.
 */
export const process = {
  // -- The six stages. Also the names of the five status rows and of "Done".
  "process.stage.DRAFT": ["Draft", "Черновик"],
  "process.stage.FLOW_REVIEW": ["Flow review", "Согласование схемы"],
  "process.stage.BUILDING": ["Building", "В разработке"],
  "process.stage.PM_REVIEW": ["PM review", "Ревью PM"],
  "process.stage.CEO_REVIEW": ["CEO review", "Ревью CEO"],
  "process.stage.DONE": ["Done", "Готово"],

  "process.actor.CLIENT": ["Client", "Клиент"],
  "process.actor.SUPPLIER": ["Supplier", "Поставщик"],
  "process.actor.ADMIN": ["Admin", "Администратор"],
  "process.actor.SYSTEM": ["System", "Система"],

  // -- People
  "process.author": ["Author", "Автор"],
  "process.pmReviewer": ["PM reviewer", "Ревьюер (PM)"],
  "process.ceo": ["CEO approval", "Одобрение CEO"],
  "process.ceo.hint": [
    "Set for the whole section, in its settings.",
    "Задаётся для всего раздела — в его настройках.",
  ],
  "process.ceo.sectionWide": [
    "Set for every process in “{section}”.",
    "Задаётся для всех процессов раздела «{section}».",
  ],
  "process.reviewer.unset": ["Not set", "Не назначен"],
  "process.reviewer.sectionDefault": ["The section's default", "По умолчанию для раздела"],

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
  "process.shots.count": ["{index} of {total}", "{index} из {total}"],
  "process.shots.caption": ["Caption", "Подпись"],
  "process.shots.captionPlaceholder": ["What this screen shows…", "Что на этом экране…"],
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
  "process.review.stages": ["Where this process stands", "На каком этапе процесс"],
  "process.review.gate.flow": ["Flow agreed", "Схема согласована"],
  "process.review.gate.pm": ["Build reviewed by the PM", "Сборка проверена PM"],
  "process.review.gate.ceo": ["Approved by the CEO", "Одобрено CEO"],
  "process.review.by": ["{name}, {when}", "{name}, {when}"],
  "process.review.someone": ["someone who has since left", "участник, которого уже нет в пространстве"],
  "process.review.waitingFor": ["waiting for {name}", "ждём {name}"],
  "process.review.nobodySet": ["nobody is set to approve it", "некому одобрить — никто не назначен"],
  "process.review.notYet": ["not yet", "пока нет"],

  "process.review.waiting.DRAFT": [
    "The author or the PM reviewer sends this to flow review when the goal, flow and steps are ready.",
    "Автор или PM отправит на согласование схемы, когда будут готовы цель, схема и шаги.",
  ],
  "process.review.waiting.FLOW_REVIEW": [
    "Waiting for {name} to agree the flow. Comment on any block in the meantime.",
    "Ждём, пока {name} согласует схему. А пока можно комментировать любой блок.",
  ],
  "process.review.waiting.BUILDING": ["{name} is building it.", "{name} делает сборку."],
  "process.review.waiting.BUILDING.nobody": [
    "Being built. Nobody is set as its author yet.",
    "В разработке. Автор пока не назначен.",
  ],
  "process.review.waiting.PM_REVIEW": [
    "Waiting for {name} to review the build.",
    "Ждём, пока {name} проверит сборку.",
  ],
  "process.review.waiting.CEO_REVIEW": [
    "Waiting for {name} to check the flow with the screenshots.",
    "Ждём, пока {name} проверит схему по скриншотам.",
  ],
  "process.review.waiting.DONE": [
    "Approved. If the process changes, its flow goes back to review.",
    "Одобрено. Если процесс изменится, схема вернётся на согласование.",
  ],

  "process.review.needs": ["Before flow review this needs: {list}.", "До согласования схемы нужно: {list}."],
  "process.review.gap.goal": ["a goal", "цель"],
  "process.review.gap.flow": ["a flow", "схема"],
  "process.review.gap.steps": ["at least one step", "хотя бы один шаг"],
  "process.review.noPm": [
    "No PM reviewer is set. Choose one above.",
    "PM-ревьюер не назначен. Выберите его выше.",
  ],
  "process.review.noCeo": [
    "Nobody is set to give the CEO approval. An administrator chooses them in the section's settings.",
    "Некому дать одобрение CEO. Администратор назначает его в настройках раздела.",
  ],
  "process.review.needsReal.one": [
    "{count} step still needs a real screenshot before CEO review.",
    "{count} шагу ещё нужен реальный скриншот до ревью CEO.",
  ],
  "process.review.needsReal.few": [
    "{count} steps still need a real screenshot before CEO review.",
    "{count} шагам ещё нужен реальный скриншот до ревью CEO.",
  ],
  "process.review.needsReal.many": [
    "{count} steps still need a real screenshot before CEO review.",
    "{count} шагам ещё нужен реальный скриншот до ревью CEO.",
  ],
  "process.review.needsReal.other": [
    "{count} steps still need a real screenshot before CEO review.",
    "{count} шага ещё нужен реальный скриншот до ревью CEO.",
  ],

  "process.action.REQUEST_FLOW": ["Send to flow review", "Отправить на согласование схемы"],
  "process.action.APPROVE_FLOW": ["Approve the flow", "Согласовать схему"],
  "process.action.REQUEST_PM": ["Send to PM review", "Отправить на ревью PM"],
  "process.action.APPROVE_PM": ["Approve and send to the CEO", "Одобрить и отправить CEO"],
  "process.action.CHANGES_PM": ["Ask for changes", "Запросить изменения"],
  "process.action.REQUEST_CEO": ["Send back to the CEO", "Вернуть на ревью CEO"],
  "process.action.APPROVE_CEO": ["Approve", "Одобрить"],
  "process.action.CHANGES_CEO": ["Send back to Building", "Вернуть в разработку"],
  "process.action.REOPEN": ["The flow changed: review it again", "Схема изменилась: согласовать заново"],

  "process.review.reason": ["What needs to change", "Что нужно изменить"],
  "process.review.reasonRequired": [
    "What needs to change? This is posted in the discussion.",
    "Что нужно изменить? Это будет опубликовано в обсуждении.",
  ],
  "process.review.reasonOptional": [
    "What needs to change? Optional, posted in the discussion.",
    "Что нужно изменить? Необязательно, публикуется в обсуждении.",
  ],
  "process.review.failed": ["Could not move this process", "Не удалось изменить этап процесса"],
  "process.review.approvedToast": [
    "Approved. A page for the team is saved in the library.",
    "Одобрено. Страница для команды сохранена в библиотеке.",
  ],
  "process.review.page": ["Read the page saved in the library", "Открыть страницу в библиотеке"],
  "process.review.pageOutdated": [
    "The library page still shows the last approved version",
    "В библиотеке пока показана последняя одобренная версия",
  ],

  // -- Elsewhere in the app
  "process.moveHint.title": [
    "A process moves through its review",
    "Процесс движется по этапам ревью",
  ],
  "process.moveHint.body": [
    "Use the buttons in its Review block to send it on or approve it.",
    "Отправить дальше или одобрить можно кнопками в блоке «Ревью».",
  ],
  "process.moveHint.notProcess": [
    "That stage is only for tasks in a process section",
    "Этот этап — только для задач из раздела процессов",
  ],
  "process.dormant.title": [
    "This task has a goal and a flow, but “{section}” is an ordinary section",
    "У задачи есть цель и схема, но «{section}» — обычный раздел",
  ],
  "process.dormant.body": [
    "Make it a process section and every task in it shows its goal, flow, steps with screenshots and review. Open tasks there become drafts.",
    "Сделайте его разделом процессов — и каждая задача в нём покажет цель, схему, шаги со скриншотами и ревью. Незавершённые задачи раздела станут черновиками.",
  ],
  "process.dormant.action": ["Make it a process section", "Сделать разделом процессов"],
  "process.dormant.done": ["“{section}” is now a process section", "«{section}» теперь раздел процессов"],
  "process.dormant.doneHint": [
    "Pick its PM reviewer and CEO in the section's settings.",
    "Выберите PM-ревьюера и CEO в настройках раздела.",
  ],
  "process.dormant.failed": ["Could not change the section", "Не удалось изменить раздел"],
  "process.form.startsAsDraft": ["Starts as a draft", "Начинается как черновик"],
  "process.form.statusLocked": ["Set by its review", "Определяется этапом ревью"],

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
    "Tasks here hold a goal, a flow, steps with screenshots and a review, and move through Draft, Flow review, Building, PM review, CEO review and Done.",
    "Задачи здесь содержат цель, схему, шаги со скриншотами и ревью и проходят этапы: черновик, согласование схемы, разработка, ревью PM, ревью CEO, готово.",
  ],
  "spaces.process.pm": ["PM reviewer", "Ревьюер (PM)"],
  "spaces.process.pmHint": [
    "Agrees the flow and reviews the build of every task here, unless a task names someone else.",
    "Согласует схему и проверяет сборку каждой задачи здесь, если в задаче не назначен другой.",
  ],
  "spaces.process.ceo": ["CEO approval", "Одобрение CEO"],
  "spaces.process.ceoHint": [
    "Gives the final approval, or sends a task back to Building.",
    "Даёт итоговое одобрение или возвращает задачу в разработку.",
  ],
  "spaces.process.nobody": ["Nobody yet", "Пока никто"],
  "spaces.process.turningOn": [
    "Open tasks in this section become drafts. Completed ones stay completed.",
    "Незавершённые задачи раздела станут черновиками. Завершённые останутся завершёнными.",
  ],
  "spaces.process.turningOff": [
    "Tasks in a review stage go back to “To do”. Their goal, flow and screenshots are kept, hidden, and return if you switch this on again.",
    "Задачи на этапах ревью вернутся в «К выполнению». Их цель, схема и скриншоты сохранятся скрытыми и вернутся, если включить снова.",
  ],

  // -- Header alerts
  "alerts.processReview.title.one": [
    "{count} process is waiting for your approval",
    "{count} процесс ждёт вашего одобрения",
  ],
  "alerts.processReview.title.few": [
    "{count} processes are waiting for your approval",
    "{count} процесса ждут вашего одобрения",
  ],
  "alerts.processReview.title.many": [
    "{count} processes are waiting for your approval",
    "{count} процессов ждут вашего одобрения",
  ],
  "alerts.processReview.title.other": [
    "{count} processes are waiting for your approval",
    "{count} процесса ждут вашего одобрения",
  ],
  "alerts.processReview.detail": [
    "Sent to you for review. Open it to approve or send it back.",
    "Отправлено вам на ревью. Откройте, чтобы одобрить или вернуть.",
  ],
  "alerts.processChanges.title.one": [
    "{count} process of yours is in Building",
    "{count} ваш процесс — в разработке",
  ],
  "alerts.processChanges.title.few": [
    "{count} processes of yours are in Building",
    "{count} ваших процесса — в разработке",
  ],
  "alerts.processChanges.title.many": [
    "{count} processes of yours are in Building",
    "{count} ваших процессов — в разработке",
  ],
  "alerts.processChanges.title.other": [
    "{count} processes of yours are in Building",
    "{count} ваших процесса — в разработке",
  ],
  "alerts.processChanges.detail": [
    "The flow is agreed, or a reviewer sent it back. It is yours to build.",
    "Схема согласована или ревьюер вернул задачу. Теперь сборка за вами.",
  ],

  // -- What the rules say when they say no
  "errors.process.notProcess": [
    "That task is not in a process section.",
    "Эта задача не относится к разделу процессов.",
  ],
  "errors.process.editNotAllowed": [
    "Only the author and the PM reviewer can change a process. You can still comment on any block.",
    "Менять процесс могут только автор и PM-ревьюер. Комментировать любой блок по-прежнему можно.",
  ],
  "errors.process.statusByGate": [
    "A process moves through its review, not by changing its status. Use the buttons in its Review block.",
    "Процесс движется по этапам ревью, а не сменой статуса. Используйте кнопки в блоке «Ревью».",
  ],
  "errors.process.wrongStage": [
    "That step is not available where this process stands now. Reload to see its current stage.",
    "Это действие недоступно на текущем этапе процесса. Обновите страницу, чтобы увидеть актуальный этап.",
  ],
  "errors.process.notAuthor": [
    "Only the author or the PM reviewer can send a process for review.",
    "Отправить процесс на ревью могут только автор или PM-ревьюер.",
  ],
  "errors.process.notPm": [
    "Only the PM reviewer, {name}, can do that.",
    "Это может сделать только PM-ревьюер: {name}.",
  ],
  "errors.process.noPm": [
    "This process has no PM reviewer yet. Choose one on the task, or set a default in the section's settings.",
    "У процесса пока нет PM-ревьюера. Выберите его в задаче или задайте по умолчанию в настройках раздела.",
  ],
  "errors.process.notCeo": [
    "Only {name} can give the CEO approval.",
    "Одобрение CEO может дать только {name}.",
  ],
  "errors.process.noCeo": [
    "Nobody is set to give the CEO approval yet. An administrator chooses them in the section's settings.",
    "Пока некому дать одобрение CEO. Администратор назначает его в настройках раздела.",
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
    "{count} step still needs a real screenshot before this can go to the CEO.",
    "{count} шагу ещё нужен реальный скриншот, прежде чем отправлять CEO.",
  ],
  "errors.process.needsRealScreenshots.few": [
    "{count} steps still need a real screenshot before this can go to the CEO.",
    "{count} шагам ещё нужен реальный скриншот, прежде чем отправлять CEO.",
  ],
  "errors.process.needsRealScreenshots.many": [
    "{count} steps still need a real screenshot before this can go to the CEO.",
    "{count} шагам ещё нужен реальный скриншот, прежде чем отправлять CEO.",
  ],
  "errors.process.needsRealScreenshots.other": [
    "{count} steps still need a real screenshot before this can go to the CEO.",
    "{count} шага ещё нужен реальный скриншот, прежде чем отправлять CEO.",
  ],
  "errors.process.needsPmApproval": [
    "The PM has not approved this build, so it goes to PM review first.",
    "PM ещё не одобрил эту сборку, поэтому сначала — ревью PM.",
  ],
  "errors.process.commentRequired": [
    "Say what needs to change, so the author knows what to fix.",
    "Напишите, что нужно изменить, чтобы автор знал, что исправлять.",
  ],
  "errors.process.flowLocked": [
    "This is the flow of “{title}”. Only that task's author and PM reviewer can change it.",
    "Это схема процесса «{title}». Менять её могут только автор и PM-ревьюер этой задачи.",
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
