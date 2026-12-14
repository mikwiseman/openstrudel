import XCTest

/// Runs against tests/fixtures/team.ts on a disposable simulator. Team, News and Statistics share a composer and search.
final class TeamUITests: XCTestCase {
    private var control = ""
    private let environment = ProcessInfo.processInfo.environment

    /// Begin with email. A link or QR code is still available for self-hosted Homes.
    @MainActor
    func testANewInstallOpensOnTheWelcome() throws {
        guard environment["OPENSTRUDEL_TEAM_FIXTURE"] != nil else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        let app = launch()
        let email = app.textFields["signInEmail"]
        let next = app.buttons["signInContinue"]
        XCTAssertTrue(email.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertTrue(next.exists)
        XCTAssertFalse(next.isEnabled)
        XCTAssertTrue(app.buttons["pasteInvitation"].isHittable)
        XCTAssertEqual(app.tabBars.count, 0)
        capture("welcome", app)
        email.tap()
        email.typeText("alex.work@example")
        XCTAssertFalse(next.isEnabled)
        email.typeText(".com")
        XCTAssertTrue(next.isEnabled)
    }

    @MainActor
    func testNewsOpensTheChosenStoryOnTheFirstTap() async throws {
        continueAfterFailure = false
        guard let fixture = environment["OPENSTRUDEL_TEAM_FIXTURE"] else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        control = fixture
        let app = launch()
        try await pair(app, "/invite")
        let consent = app.buttons["acceptAIDataSharing"]
        if consent.waitForExistence(timeout: 5) { consent.tap() }
        let news = app.buttons["homePage-news"]
        XCTAssertTrue(news.waitForExistence(timeout: 30))
        news.tap()
        try await expectSelected(news)
        XCTAssertFalse(app.buttons["teamLead"].exists, "Team is offscreen on News")
        XCTAssertFalse(app.descendants(matching: .any)["statisticsRoot"].exists)
        // Repeat the first selection after visiting its desk. A visit must not consume the next navigation.
        for title in ["назвал цену ускорителя", "назвал цену ускорителя", "аренда катеров"] {
            let headline = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'news' AND label CONTAINS %@", title)).firstMatch
            XCTAssertTrue(headline.waitForExistence(timeout: 20), app.debugDescription)
            headline.tap()
            let article = app.scrollViews["newsStory"]
            XCTAssertTrue(article.waitForExistence(timeout: 8), app.debugDescription)
            XCTAssertTrue(article.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch.exists)
            XCTAssertTrue(app.buttons["makePost"].exists)
            back(app)
            XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 8))
            back(app)
            try await expectSelected(news)
        }
        let search = app.textFields["newsSearchField"]
        search.tap()
        search.typeText("Cadarn Meetup")
        try await expectValue(search, "Cadarn Meetup")
        let team = app.buttons["homePage-team"]
        team.tap()
        try await expectSelected(team)
        XCTAssertTrue(app.buttons["teamLead"].waitForExistence(timeout: 10))
        XCTAssertFalse(search.exists)
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3), "News search should release the keyboard on Team")
        news.tap()
        try await expectSelected(news)
        try await expectValue(search, "Cadarn Meetup")
        XCTAssertFalse(app.keyboards.firstMatch.exists)
    }

    @MainActor
    func testStatisticsOpensFromChatSearchSettings() async throws {
        continueAfterFailure = false
        guard let fixture = environment["OPENSTRUDEL_TEAM_FIXTURE"] else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        control = fixture
        let app = launch()
        try await pair(app, "/invite")
        let consent = app.buttons["acceptAIDataSharing"]
        if consent.waitForExistence(timeout: 5) { consent.tap() }
        let search = app.buttons["openChats"]
        XCTAssertTrue(search.waitForExistence(timeout: 30))
        search.tap()
        let settings = app.buttons["teamSettings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let statistics = app.buttons["openStatistics"]
        XCTAssertTrue(statistics.waitForExistence(timeout: 10))
        statistics.tap()
        XCTAssertTrue(app.staticTexts["statisticsRequests"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["openProgress"].exists, "Settings has no route to the chat Home’s progress page")
        capture("statistics-via-chat-search", app)
    }

    @MainActor
    func testTheHomeItsPlacesAndTheOneComposer() async throws {
        continueAfterFailure = false
        guard let fixture = environment["OPENSTRUDEL_TEAM_FIXTURE"] else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        control = fixture
        let app = launch()
        // The second Home first: the Home paired last is the chat's.
        try await pair(app, "/invite2")
        let consent = app.buttons["acceptAIDataSharing"]
        if consent.waitForExistence(timeout: 5) { capture("consent", app); consent.tap() }
        try await pair(app, "/invite")
        let state = try await read("/")
        let id: (String) throws -> String = { key in try XCTUnwrap(state[key] as? String) }

        // 1. Home is the first screen: no tab bar, three words over three pages (Team, News, Statistics), opening on Team.
        let home = app.descendants(matching: .any)["homeRoot"]
        XCTAssertTrue(home.waitForExistence(timeout: 40), app.debugDescription)
        XCTAssertEqual(app.tabBars.count, 0, "Team, News, and Statistics live on the home itself")
        let team = app.buttons["homePage-team"], news = app.buttons["homePage-news"], stats = app.buttons["homePage-statistics"]
        XCTAssertTrue(team.waitForExistence(timeout: 10) && news.exists && stats.exists, app.debugDescription)
        XCTAssertEqual([team.label, news.label, stats.label], ["Команда", "Новости", "Статистика"])
        XCTAssertTrue(team.isSelected && !news.isSelected && !stats.isSelected, "The home opens on Team")
        let composer = app.buttons["homeComposer"], search = app.buttons["openChats"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10) && search.exists, app.debugDescription)
        XCTAssertFalse(app.textFields["Сообщение"].exists, "The home's capsule opens the composer; it is not a second one")
        try await Task.sleep(for: .seconds(1))
        capture("01-team", app)
        news.tap()
        try await expectSelected(news)
        XCTAssertTrue(composer.isHittable && search.isHittable, "The dock stands under Team and News")
        XCTAssertTrue(app.descendants(matching: .any)["newsLeadCard"].waitForExistence(timeout: 15), app.debugDescription)
        try await Task.sleep(for: .seconds(2))
        capture("02-news", app)
        stats.tap()
        try await expectSelected(stats)
        XCTAssertTrue(app.descendants(matching: .any)["statisticsRoot"].waitForExistence(timeout: 15), app.debugDescription)
        try await Task.sleep(for: .seconds(1))
        capture("03-statistics", app)
        team.tap()
        try await expectSelected(team)

        // 2. The chat first, then one list: who has something waiting, who is working, then the latest answers.
        let lead = app.buttons["teamLead"]
        let rows = try ["news", "startups", "failing", "working", "fresh"].map { app.buttons["teamMember-" + (try id($0))] }
        XCTAssertTrue(lead.waitForExistence(timeout: 10), app.debugDescription)
        for row in rows { XCTAssertTrue(row.waitForExistence(timeout: 20), app.debugDescription) }
        XCTAssertEqual(rows.map(\.label), ["News", "Startups", "Репетитор", "Рецепты", "Тренер"])
        for row in [lead] + rows { XCTAssertGreaterThanOrEqual(row.frame.height, 44) }
        let failing = rows[2], working = rows[3], fresh = rows[4]
        try await expect(working, says: "Работает…")
        // The Home names the cause; the row words it itself and never shows the Home's sentence.
        try await expect(failing, says: "Нужен вход в аккаунт модели")
        XCTAssertFalse(value(failing).contains("Войдите"), value(failing))
        XCTAssertFalse(value(fresh).contains("Есть новое"), "Everything written before the first meeting counts as seen")
        // A result that says what is now true is shown by that line, not by the report's first words.
        try await expect(fresh, says: "План на утро готов: двадцать минут.")

        XCTAssertLessThan(lead.frame.minY, failing.frame.minY)
        XCTAssertLessThan(failing.frame.minY, working.frame.minY, "Whoever has something waiting comes first")
        for row in [rows[0], rows[1], fresh] { XCTAssertLessThan(working.frame.minY, row.frame.minY, "Then whoever is working") }

        // 2a. One list. Only a teammate from another Home needs a destination on the row.
        let gardener = app.buttons["teamMember-" + (try id("gardener"))]
        XCTAssertTrue(gardener.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(value(gardener).contains("Дачный Mac"), value(gardener))
        XCTAssertFalse(value(failing).contains("Тестовый Mac"), value(failing))
        XCTAssertFalse(app.buttons["teamHome-all"].exists, app.debugDescription)
        capture("home-team", app)
        bring(fresh, in: app)
        fresh.press(forDuration: 1.2)
        let pin = app.buttons["Закрепить"]
        XCTAssertTrue(pin.waitForExistence(timeout: 5), app.debugDescription); pin.tap()
        try await expect(fresh, says: "Закреплено")
        XCTAssertLessThan(fresh.frame.minY, failing.frame.minY, "A pinned employee stands above the rest")
        for _ in 0..<3 { home.swipeDown() }
        capture("home-pinned", app)
        bring(fresh, in: app)
        fresh.press(forDuration: 1.2)
        let unpin = app.buttons["Открепить"]
        XCTAssertTrue(unpin.waitForExistence(timeout: 5), app.debugDescription); unpin.tap()
        XCTAssertFalse(value(fresh).contains("Закреплено"))
        for _ in 0..<3 { home.swipeDown() }
        XCTAssertTrue(value(gardener).contains("Ждёт вас"), "A row whose employee has a card waiting says so")

        // 2b. What waits leads the Team page, from every Home, the newest first. The second Home keeps two cards: a
        // promise with its day, then words that will leave, which are read on their page before anything is sent. The
        // first Home has an employee whose run failed, which comes last. Each leaves when it is decided.
        let count = app.buttons["needsCount"], readFirst = app.buttons["needRead"]
        XCTAssertTrue(count.waitForExistence(timeout: 20), app.debugDescription)
        try await expectLabel(count, says: "3")
        let first = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "need-")).firstMatch
        XCTAssertTrue(first.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "Садовник", "Дачный Mac")).firstMatch.exists, first.debugDescription)
        // The promise leads, with its day; «Готово» closes it from the home.
        let done = app.buttons["needAction-done"]
        XCTAssertTrue(done.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "Укрыть розы", "завтра")).firstMatch.exists, app.debugDescription)
        capture("home-needs", app)
        done.tap()
        // Then the words that would leave: on the home their first lines and to whom, as Telegram shows them, but no Send.
        XCTAssertTrue(readFirst.waitForExistence(timeout: 15), "Words that leave are not sent from the home")
        XCTAssertFalse(app.buttons["needAction-send"].exists)
        let glimpse = app.descendants(matching: .any)["needGlimpse"]
        XCTAssertTrue(glimpse.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(glimpse.label.contains("Сосед") && glimpse.label.contains("Шланги уберём в субботу"), glimpse.label)
        capture("home-needs-send", app)
        readFirst.tap()
        XCTAssertTrue(app.descendants(matching: .any)["insightsRoot"].waitForExistence(timeout: 10), app.debugDescription)
        let draft = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Шланги уберём в субботу")).firstMatch
        XCTAssertTrue(draft.waitForExistence(timeout: 10), "The whole text stands on the page")
        XCTAssertTrue(app.buttons["needAction-send"].exists && app.buttons["needEdit"].exists, app.debugDescription)
        capture("needs", app)
        app.buttons["needAction-draft"].tap()
        XCTAssertTrue(draft.waitForNonExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "needDecided-")).firstMatch.waitForExistence(timeout: 15), app.debugDescription)
        capture("needs-decided", app)
        back(app)
        // Then the employee whose run failed: its page is one press away, and «Завтра» sets it aside on this device.
        let later = app.buttons["needAction-later"]
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "need-failing:")).firstMatch
        XCTAssertTrue(later.waitForExistence(timeout: 15) && card.exists, app.debugDescription)
        XCTAssertTrue(card.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Репетитор")).firstMatch.exists, card.debugDescription)
        app.buttons["needAction-open"].tap()
        XCTAssertTrue(app.buttons["openEmployeeDetails"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(app.buttons["openEmployeeDetails"].value as? String, "Репетитор")
        back(app)
        XCTAssertTrue(later.waitForExistence(timeout: 10), app.debugDescription); later.tap()
        XCTAssertTrue(card.waitForNonExistence(timeout: 10), app.debugDescription)
        try await expect(failing, says: "Нужен вход в аккаунт модели")
        capture("home-calm", app)

        // 3. Unified News page: combines AI News and Startups with category filters, hero card, and 1-tap Story/Edition.
        news.tap()
        try await expectSelected(news)
        XCTAssertTrue(app.descendants(matching: .any)["homeNews"].waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any)["newsLeadCard"].waitForExistence(timeout: 20), app.debugDescription)
        try await Task.sleep(for: .seconds(2))
        capture("home-news", app)
        team.tap()
        try await expectSelected(team)

        // 4. A result lands while the home is in sight: its row says so within a few seconds.
        _ = try await read("/arrive")
        try await expect(fresh, says: "Есть новое")
        try await expect(fresh, says: "лёгкий бег")

        // 5. An ordinary employee's page is its chat: its rhythm in one quiet line, its results, and its own composer.
        open(fresh, in: app)
        let title = app.buttons["openEmployeeDetails"]
        XCTAssertTrue(title.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(title.value as? String, "Тренер")
        let rhythm = app.buttons["employeeRhythm"]
        XCTAssertTrue(rhythm.waitForExistence(timeout: 15), app.debugDescription)
        try await expectLabel(rhythm, says: "Каждый день в")
        // One line that never wraps: the rhythm and the next run's day; «и ещё 1» is always spoken, shown when it fits.
        XCTAssertTrue(rhythm.label.contains("следующий") && rhythm.label.contains("и ещё 1") && !rhythm.label.contains("ноября"), rhythm.label)
        if environment["OPENSTRUDEL_TEXT_SIZE"] == nil { XCTAssertLessThan(rhythm.frame.height, 60, "The page's head is one line") }
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "памятке о приседаниях")).firstMatch.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "](<")).firstMatch.exists, "A link written with an angle-bracket address reads as a link")
        capture("employee", app)
        // The quiet line opens the details, where a schedule can be paused.
        rhythm.tap()
        XCTAssertTrue(app.buttons["saveEmployeeChanges"].waitForExistence(timeout: 10), app.debugDescription)
        app.buttons["saveEmployeeChanges"].tap()
        // It is written to directly, and it answers in its own chat.
        let employeeField = app.textFields["Сообщение"]
        XCTAssertTrue(employeeField.waitForExistence(timeout: 10), app.debugDescription)
        employeeField.tap()
        // A fresh simulator explains its keyboard once.
        let tip = app.buttons["Continue"]
        if tip.waitForExistence(timeout: 3) { tip.tap() }
        employeeField.typeText("Сколько минут завтра?")
        let sendToEmployee = app.buttons["sendMessage"]
        XCTAssertTrue(sendToEmployee.waitForExistence(timeout: 5), app.debugDescription); sendToEmployee.tap()
        XCTAssertTrue(app.staticTexts["Принято: Сколько минут завтра?"].waitForExistence(timeout: 30), app.debugDescription)
        capture("employee-chat", app)
        // Home again: its row says the answer and nothing unread; the chat's row still speaks for the main assistant.
        back(app)
        XCTAssertTrue(fresh.waitForExistence(timeout: 10), app.debugDescription)
        try await expect(fresh, says: "Принято: Сколько минут завтра?", within: 30)
        XCTAssertFalse(value(fresh).contains("Есть новое"), value(fresh))
        XCTAssertFalse(value(lead).contains("Сколько минут"), value(lead))
        // The main chat keeps its own conversation and draft.
        open(lead, in: app)
        XCTAssertTrue(app.buttons["openEmployeeDetails"].waitForExistence(timeout: 10), app.debugDescription)
        try await expectValue(app.buttons["openEmployeeDetails"], "Тестовый Mac")
        XCTAssertFalse(app.staticTexts["Принято: Сколько минут завтра?"].exists, app.debugDescription)
        back(app)

        // 6. A run that failed is said on the employee's page, with since when and why.
        open(failing, in: app)
        let failure = app.buttons["readerFailing"]
        XCTAssertTrue(failure.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(failure.label.contains("Слова на вечер") && failure.label.contains("Нужен вход в аккаунт модели")
                      && failure.label.contains("вчера") && !failure.label.contains("Войдите"), failure.label)
        capture("employee-failing", app)
        back(app)

        // 7. The working employee finishes: its row stops saying so.
        _ = try await read("/release")
        try await expect(working, says: "Меню на неделю готово")
        XCTAssertFalse(value(working).contains("Работает…"))

        // 8. A desk and one of its stories.
        open(rows[0], in: app)
        XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any)["newsStatus"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Выпуск"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["discussDesk"].waitForExistence(timeout: 10), app.debugDescription)
        try await Task.sleep(for: .seconds(2))
        capture("desk", app)
        let story = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Клён 3")).firstMatch
        XCTAssertTrue(story.waitForExistence(timeout: 10), app.debugDescription); story.tap()
        XCTAssertTrue(app.scrollViews["newsStory"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["discussStory"].waitForExistence(timeout: 10), app.debugDescription)
        // The story's picture is the fixture's own, so it is there.
        XCTAssertTrue(app.images["newsPicture"].waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(app.textFields["Сообщение"].exists)
        capture("story", app)
        back(app)
        XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 10), app.debugDescription)
        back(app)

        // 8a. On the News page, tapping the lead card opens its story directly, and the way back returns to News.
        news.tap()
        try await expectSelected(news)
        let leadButton = app.buttons.matching(NSPredicate(format: "identifier == 'newsLeadCard' AND label CONTAINS %@", "назвал цену ускорителя")).firstMatch
        XCTAssertTrue(leadButton.waitForExistence(timeout: 15), app.debugDescription)
        leadButton.tap()
        XCTAssertTrue(app.scrollViews["newsStory"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["makePost"].waitForExistence(timeout: 10), "A post is one press from a story")
        back(app)
        XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 10), app.debugDescription)
        back(app)
        try await expectSelected(news)
        team.tap()
        try await expectSelected(team)

        // 9. The second desk opens from its row in Team, reads under its name and its edition under the name it was given.
        open(rows[1], in: app)
        XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Стартапы за день"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertFalse(app.staticTexts["Утренний выпуск"].exists)
        XCTAssertEqual(app.buttons["readerTitle"].value as? String, "Startups")
        capture("second-desk", app)
        // A desk's settings open from its title, as an employee's do.
        app.buttons["readerTitle"].tap()
        let close = app.buttons["saveEmployeeChanges"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), app.debugDescription); close.tap()
        XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 10), app.debugDescription)
        back(app)

        // 10. Statistics lives directly on the third page of Home.
        stats.tap()
        try await expectSelected(stats)
        XCTAssertTrue(app.descendants(matching: .any)["statisticsRoot"].waitForExistence(timeout: 10), app.debugDescription)
        try await Task.sleep(for: .seconds(2))
        capture("statistics", app)
        let progress = app.buttons["openProgress"]
        for _ in 0..<8 where !progress.exists || !progress.isHittable { app.swipeUp() }
        XCTAssertTrue(progress.waitForExistence(timeout: 10), app.debugDescription); progress.tap()
        XCTAssertTrue(app.descendants(matching: .any)["progressRoot"].waitForExistence(timeout: 10), app.debugDescription)
        capture("progress", app)
        back(app)
        team.tap()
        try await expectSelected(team)

        // 10a. The evening polls are a place behind one quiet line of today's page: the day's answers with the people
        // side by side, what stands out, each question over the weeks, and the chat they live in.
        let polls = app.buttons["homeCheckIns"]
        XCTAssertTrue(polls.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertEqual(polls.label, "Пульс")
        bring(polls, in: app); polls.tap()
        XCTAssertTrue(app.descendants(matching: .any)["checkInsRoot"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(app.staticTexts["checkInDay"].label, "Сегодня")
        let anya = app.descendants(matching: .any)["checkInPerson-42"], mark = app.descendants(matching: .any)["checkInPerson-77"]
        XCTAssertTrue(anya.waitForExistence(timeout: 10) && mark.exists, app.debugDescription)
        XCTAssertTrue((anya.value as? String ?? "").contains("Энергия 9"), anya.debugDescription)
        XCTAssertTrue((mark.value as? String ?? "").contains("Пока без ответа"), mark.debugDescription)
        // His calm fell against the week before, and her energy today is far above her usual.
        for kind in ["week:", "unusual:"] {
            XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "checkInStandout-" + kind)).firstMatch.exists, app.debugDescription)
        }
        capture("polls", app)
        // The chat the polls live in is one tap away, and it is only read.
        let source = app.buttons["checkInSource"]
        for _ in 0..<6 where !source.exists || !source.isHittable { app.swipeUp() }
        // Its whole capsule is in sight before it is pressed: on a short screen the first swipe shows only its edge.
        for _ in 0..<3 where source.frame.maxY > app.frame.maxY - 40 { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(app.descendants(matching: .any)["checkInWeeks"].exists, app.debugDescription)
        capture("polls-weeks", app)
        source.tap()
        XCTAssertTrue(app.descendants(matching: .any)["reader"].waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(app.textFields["Сообщение"].exists)
        back(app); back(app)

        // 11. The team's first row is the chat itself; an approval arrives there as a card with its two answers.
        open(lead, in: app)
        XCTAssertTrue(app.buttons["openEmployeeDetails"].waitForExistence(timeout: 10), app.debugDescription)
        _ = try await read("/ask")
        let decline = app.buttons["Отказать"], allow = app.buttons["Разрешить"]
        XCTAssertTrue(allow.waitForExistence(timeout: 20) && decline.exists, app.debugDescription)
        // The action's arguments read as rows of name and value, not as JSON.
        XCTAssertTrue(app.staticTexts["partners@lodka.example"].waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "\"to\":")).firstMatch.exists, app.debugDescription)
        try await Task.sleep(for: .seconds(1))
        capture("chat-card", app)
        decline.tap()
        XCTAssertTrue(app.staticTexts["Хорошо, не отправляю."].waitForExistence(timeout: 20), app.debugDescription)
        back(app)
        // The home's capsule opens the same chat with the keyboard up.
        XCTAssertTrue(composer.waitForExistence(timeout: 10), app.debugDescription); composer.tap()
        let field = app.textFields["Сообщение"]
        XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
        // One request, one answer, from the main assistant.
        field.tap(); field.typeText("Спасибо")
        let send = app.buttons["sendMessage"]
        XCTAssertTrue(send.waitForExistence(timeout: 5), app.debugDescription); send.tap()
        XCTAssertTrue(app.staticTexts["Принято: Спасибо"].waitForExistence(timeout: 30), app.debugDescription)
        // What the bar offered before is behind one button.
        app.buttons["chatMore"].tap()
        XCTAssertTrue(app.buttons["chatHistory"].waitForExistence(timeout: 5) && app.buttons["chatSettings"].exists, app.debugDescription)
        app.buttons["chatHistory"].tap()
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 10), app.debugDescription)
        capture("search", app)
        app.buttons["Готово"].firstMatch.tap()
        back(app)

        // 12. Search and settings open from the home too.
        XCTAssertTrue(search.waitForExistence(timeout: 10), app.debugDescription); search.tap()
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 10), app.debugDescription)
        app.buttons["Готово"].firstMatch.tap()
        app.buttons["openSettings"].tap()
        XCTAssertTrue(app.buttons["openStatistics"].waitForExistence(timeout: 10), app.debugDescription)
        capture("settings", app)
        app.buttons["openStatistics"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["statisticsRoot"].waitForExistence(timeout: 10), app.debugDescription)
        app.terminate()
    }

    /// On an iPad at full width the home stands beside the open place, as on the Mac: the chat first, then whatever a
    /// row or a tile opens. The home keeps its search; the composer is the chat's own.
    @MainActor
    func testAnIPadShowsTheHomeBesideTheOpenPlace() async throws {
        continueAfterFailure = false
        guard let fixture = environment["OPENSTRUDEL_TEAM_FIXTURE"] else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        guard UIDevice.current.userInterfaceIdiom == .pad else { throw XCTSkip("An iPad's layout.") }
        control = fixture
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = launch()
        try await pair(app, "/invite")
        let consent = app.buttons["acceptAIDataSharing"]
        if consent.waitForExistence(timeout: 5) { consent.tap() }
        let state = try await read("/")
        XCTAssertTrue(app.descendants(matching: .any)["homeRoot"].waitForExistence(timeout: 40), app.debugDescription)
        XCTAssertTrue(app.buttons["openEmployeeDetails"].waitForExistence(timeout: 20), "The chat is open beside the home: " + app.debugDescription)
        XCTAssertTrue(app.buttons["openChats"].exists && !app.buttons["homeComposer"].exists, app.debugDescription)
        XCTAssertEqual(app.tabBars.count, 0)
        XCTAssertTrue(app.buttons["openNews"].waitForExistence(timeout: 20), app.debugDescription)
        try await Task.sleep(for: .seconds(2))
        capture("ipad-home-chat", app)
        // The desk's row sits lower in the one list now: it is brought above the search capsule before it is pressed.
        let desk = app.buttons["teamMember-" + (try XCTUnwrap(state["news"] as? String))]
        open(desk, in: app)
        XCTAssertTrue(app.scrollViews["newsToday"].waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any)["homeRoot"].exists, "The home stays beside the desk")
        try await Task.sleep(for: .seconds(2))
        capture("ipad-desk", app)
        open(app.buttons["teamMember-" + (try XCTUnwrap(state["fresh"] as? String))], in: app)
        // An employee's page is its chat, beside the same home, with its own composer.
        XCTAssertTrue(app.buttons["employeeRhythm"].waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertEqual(app.buttons["openEmployeeDetails"].value as? String, "Тренер")
        XCTAssertTrue(app.textFields["Сообщение"].exists && app.descendants(matching: .any)["homeRoot"].exists, app.debugDescription)
        capture("ipad-employee", app)
    }

    /// The chat grows out of a glass capsule at the bottom of the home, or of an employee's page, and goes back into
    /// it while its keyboard is still on its way, after a sheet over the chat has closed. SwiftUI's glass effect on
    /// those capsules took the app down right here within a few rounds; UIKit's glass does not.
    @MainActor
    func testTheChatGoesBackIntoItsCapsuleWithTheKeyboardUp() async throws {
        continueAfterFailure = false
        guard let fixture = environment["OPENSTRUDEL_TEAM_FIXTURE"] else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        control = fixture
        let app = launch()
        try await pair(app, "/invite2")
        let consent = app.buttons["acceptAIDataSharing"]
        if consent.waitForExistence(timeout: 5) { consent.tap() }
        try await pair(app, "/invite")
        let state = try await read("/")
        let composer = app.buttons["homeComposer"], field = app.textFields["Сообщение"]
        let employee = app.buttons["teamMember-" + (try XCTUnwrap(state["fresh"] as? String))]
        XCTAssertTrue(composer.waitForExistence(timeout: 40), app.debugDescription)
        for round in 0..<9 {
            // Every third round is an employee's own chat, opened from its row.
            let viaPage = round % 3 == 2
            if viaPage { open(employee, in: app) } else { composer.tap() }
            XCTAssertTrue(field.waitForExistence(timeout: 10), "round \(round): " + app.debugDescription)
            if round == 0 { let tip = app.buttons["Continue"]; if tip.waitForExistence(timeout: 3) { tip.tap() } }
            // A letter and its removal: the keyboard is up and no draft is left behind.
            field.tap(); field.typeText("а" + XCUIKeyboardKey.delete.rawValue)
            app.buttons["chatMore"].tap()
            XCTAssertTrue(app.buttons["chatHistory"].waitForExistence(timeout: 5), app.debugDescription); app.buttons["chatHistory"].tap()
            XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 10), app.debugDescription)
            app.buttons["Готово"].firstMatch.tap()
            back(app)
            XCTAssertTrue(composer.waitForExistence(timeout: 10), "round \(round): " + app.debugDescription)
        }
    }

    /// The Home names why a run failed; the row words it in the interface's own language and never shows the Home's
    /// sentence. A group's switches live in one menu, and its Home keeps what is chosen there.
    @MainActor
    func testANamedCauseSpeaksTheInterfaceLanguageAndAGroupHasItsSwitches() async throws {
        continueAfterFailure = false
        guard let fixture = environment["OPENSTRUDEL_TEAM_FIXTURE"] else { throw XCTSkip("Start tests/fixtures/team.ts and pass its control URL.") }
        control = fixture
        var app = launch(language: "en")
        try await pair(app, "/invite")
        let consent = app.buttons["acceptAIDataSharing"]
        if consent.waitForExistence(timeout: 5) { consent.tap() }
        let state = try await read("/")
        let tutor = "teamMember-" + (try XCTUnwrap(state["failing"] as? String))

        // 1. An English screen: English words, none of the Home's Russian.
        var failing = app.buttons[tutor]
        XCTAssertTrue(failing.waitForExistence(timeout: 40), app.debugDescription)
        try await expect(failing, says: "Needs a model sign-in", within: 60)
        XCTAssertNil(value(failing).range(of: "[А-Яа-яЁё]", options: .regularExpression), value(failing))
        bring(failing, in: app)
        capture("failing-row-en", app)
        // Its group's menu says the switches in English too.
        try groupMenu(of: failing, in: app, cause: "Needs a model sign-in").tap()
        for label in ["Publish transcripts of voice and video", "Answer every message", "Answer only when mentioned"] {
            XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        }
        capture("group-menu-en", app)

        // 2. The same row in Russian.
        app.terminate()
        app = launch()
        failing = app.buttons[tutor]
        XCTAssertTrue(failing.waitForExistence(timeout: 40), app.debugDescription)
        try await expect(failing, says: "Нужен вход в аккаунт модели", within: 60)
        XCTAssertFalse(value(failing).contains("Войдите"), value(failing))
        bring(failing, in: app)
        capture("failing-row-ru", app)

        // 3. The group's one control: the pause, its transcripts, when it answers.
        let menu = try groupMenu(of: failing, in: app, cause: "Нужен вход в аккаунт модели")
        capture("group-row", app)
        menu.tap()
        let transcripts = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Публиковать расшифровки голосовых и видео")).firstMatch
        XCTAssertTrue(transcripts.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue(app.buttons["toggleTelegramGroup--4242"].exists, app.debugDescription)
        for label in ["Отвечать на каждое сообщение", "Отвечать только на упоминание"] {
            XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch.exists, app.debugDescription)
        }
        capture("group-menu", app)
        // Switched off, it stays off: its Home keeps the choice, and the menu reads the Home's own answer back.
        _ = await XCTWaiter().fulfillment(of: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: transcripts)], timeout: 10)
        transcripts.tap()
        _ = await XCTWaiter().fulfillment(of: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: menu)], timeout: 10)
        capture("group-row-after-transcripts", app)
        try await kept("transcripts", "off")
        menu.tap()
        XCTAssertTrue(transcripts.waitForExistence(timeout: 5), app.debugDescription)
        capture("group-menu-transcripts-off", app)
        let only = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Отвечать только на упоминание")).firstMatch
        _ = await XCTWaiter().fulfillment(of: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: only)], timeout: 10)
        only.tap()
        try await kept("replies", "mentions")
        XCTAssertTrue(app.staticTexts["Отвечает на @упоминание и ответы боту"].waitForExistence(timeout: 10), app.debugDescription)
        capture("group-row-mentions", app)
        try await kept("transcripts", "off")
    }

    /// Waits until the fixture's Home keeps a switch of its group as said.
    @MainActor private func kept(_ key: String, _ value: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        var seen = ""
        for _ in 0..<40 {
            seen = ((try await read("/"))["group"] as? [String: Any])?[key] as? String ?? ""
            if seen == value { return }
            try await Task.sleep(for: .milliseconds(250))
        }
        XCTFail("The Home keeps \(key) as «\(seen)», not «\(value)»", file: file, line: line)
    }

    // MARK: Helpers

    /// From the home to the menu of the failing employee's Telegram group: its page, the failure line, the settings sheet
    /// and its Telegram page. The menu is returned closed.
    @MainActor private func groupMenu(of row: XCUIElement, in app: XCUIApplication, cause: String) throws -> XCUIElement {
        open(row, in: app)
        let failure = app.buttons["readerFailing"]
        XCTAssertTrue(failure.waitForExistence(timeout: 15), app.debugDescription); failure.tap()
        // An iPad's sheet is shorter than a phone's, and a row below its fold exists only once it is scrolled to.
        let telegram = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Telegram")).firstMatch
        XCTAssertTrue(app.buttons["saveEmployeeChanges"].waitForExistence(timeout: 10), app.debugDescription)
        let task = app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Слова на вечер")).firstMatch
        XCTAssertTrue(task.waitForExistence(timeout: 8) && task.isHittable, "The affected schedule should be visible without scrolling")
        XCTAssertTrue(app.staticTexts[cause].isHittable, "The schedule should explain the failure in the interface language")
        capture("affected-task-" + (cause.hasPrefix("Needs") ? "en" : "ru"), app)
        for _ in 0..<6 where !(telegram.exists && telegram.isHittable) { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(telegram.waitForExistence(timeout: 10), app.debugDescription)
        telegram.tap()
        let menu = app.buttons["telegramGroupMenu--4242"]
        XCTAssertTrue(menu.waitForExistence(timeout: 15), app.debugDescription)
        for _ in 0..<6 where !menu.isHittable { app.swipeUp(velocity: .slow) }
        return menu
    }

    @MainActor private func launch(language: String = "ru") -> XCUIApplication {
        XCUIDevice.shared.appearance = environment["OPENSTRUDEL_APPEARANCE"] == "dark" ? .dark : .light
        let app = XCUIApplication()
        app.launchArguments = ["-openstrudel.language", language, "-AppleLanguages", "(\(language))"]
        if let size = environment["OPENSTRUDEL_TEXT_SIZE"] { app.launchArguments += ["-UIPreferredContentSizeCategoryName", size] }
        app.launch()
        return app
    }

    private func value(_ row: XCUIElement) -> String { row.value as? String ?? "" }

    /// The desk's route as its paper names it; the paper's name and the row open the same reader.
    @MainActor private func newsRoute(_ app: XCUIApplication, _ row: XCUIElement) throws -> String {
        let tile = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label BEGINSWITH %@", "tile-desk:", "News")).firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 20), app.debugDescription)
        return String(tile.identifier.dropFirst("tile-desk:".count))
    }

    /// The phone's home has three pages: Team, News, Statistics.
    @MainActor private func show(pageOf element: XCUIElement, in app: XCUIApplication) {
        let identifier = element.exists ? element.identifier : ""
        let pageName = identifier.hasPrefix("news") ? "news" : identifier.hasPrefix("statistics") ? "statistics" : "team"
        let word = app.buttons["homePage-" + pageName]
        guard word.exists, !word.isSelected else { return }
        word.tap()
        _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "selected == true"), object: word)], timeout: 5)
    }

    @MainActor private func expectSelected(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) async throws {
        let chosen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "selected == true"), object: element)
        let result = await XCTWaiter().fulfillment(of: [chosen], timeout: 10)
        XCTAssertEqual(result, .completed, element.label, file: file, line: line)
    }

    /// Brings an element of the home between its top and the dock, on its own page.
    @MainActor private func bring(_ element: XCUIElement, in app: XCUIApplication) {
        show(pageOf: element, in: app)
        let home = app.descendants(matching: .any)["homeRoot"], dock = app.buttons["homeComposer"].exists ? app.buttons["homeComposer"] : app.buttons["openChats"]
        for _ in 0..<4 where element.exists && element.frame.minY < 110 { home.swipeDown(velocity: .slow) }
        for _ in 0..<6 where element.exists && dock.exists && element.frame.maxY > dock.frame.minY - 12 { home.swipeUp(velocity: .slow) }
    }

    /// A row below the dock is scrolled above it before it is pressed.
    @MainActor private func open(_ row: XCUIElement, in app: XCUIApplication) {
        // On a phone the dock is the composer capsule; beside an open place it is the search capsule.
        let dock = app.buttons["homeComposer"].exists ? app.buttons["homeComposer"] : app.buttons["openChats"]
        XCTAssertTrue(row.waitForExistence(timeout: 20), app.debugDescription)
        show(pageOf: row, in: app)
        for _ in 0..<4 where dock.exists && row.frame.maxY > dock.frame.minY - 12 {
            app.descendants(matching: .any)["homeRoot"].swipeUp(velocity: .slow)
        }
        row.tap()
    }

    @MainActor private func back(_ app: XCUIApplication) {
        let button = app.navigationBars.buttons.element(boundBy: 0)
        XCTAssertTrue(button.waitForExistence(timeout: 10), app.debugDescription)
        button.tap()
    }

    /// The catalogue is polled, so a row changes within a few seconds.
    @MainActor private func expect(_ row: XCUIElement, says text: String, within timeout: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) async throws {
        let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", text), object: row)
        let result = await XCTWaiter().fulfillment(of: [said], timeout: timeout)
        XCTAssertEqual(result, .completed, "\(row.label): \(value(row))", file: file, line: line)
    }

    @MainActor private func expectValue(_ element: XCUIElement, _ text: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: element)
        let result = await XCTWaiter().fulfillment(of: [said], timeout: 15)
        XCTAssertEqual(result, .completed, (element.value as? String) ?? "", file: file, line: line)
    }

    @MainActor private func expectLabel(_ element: XCUIElement, says text: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", text), object: element)
        let result = await XCTWaiter().fulfillment(of: [said], timeout: 15)
        XCTAssertEqual(result, .completed, element.label, file: file, line: line)
    }

    @MainActor private func pair(_ app: XCUIApplication, _ path: String) async throws {
        let invite = try await read(path)
        app.open(try XCTUnwrap(URL(string: XCTUnwrap(invite["url"] as? String))))
        let confirm = app.buttons["confirmMacPairing"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 15), app.debugDescription)
        confirm.tap(); app.finishDevicePairing()
    }

    @MainActor private func read(_ path: String) async throws -> [String: Any] {
        let (data, response) = try await URLSession.shared.data(from: try XCTUnwrap(URL(string: control + path)))
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// A screenshot kept with the test, and beside the others when a folder is named for them.
    @MainActor private func capture(_ name: String, _ app: XCUIApplication) {
        let screenshot = XCUIScreen.main.screenshot()
        let shot = XCTAttachment(screenshot: screenshot); shot.name = name; shot.lifetime = .keepAlways; add(shot)
        guard let folder = environment["OPENSTRUDEL_SHOTS"] else { return }
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent(name + (environment["OPENSTRUDEL_SHOT_SUFFIX"] ?? "") + ".png"))
    }
}
