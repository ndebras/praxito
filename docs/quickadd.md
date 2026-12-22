# Quick add

One sentence in English or French becomes a complete task (SAI-01):
`Payer la facture d'électricité chaque 1er du mois p2 #Maison` gives the title "Payer la
facture d'électricité", priority P2, project Maison, a monthly recurrence on the 1st and its first date.

The parser is pure code in `api/src/praxis/quickadd/` (no database, no network). It uses
its own grammar, with no `dateparser`: rules written for both languages were easier to
make reliable than a generic library, and `python-dateutil` computes the first
occurrence of a recurrence.

## What it understands

| Element | English | French |
| --- | --- | --- |
| Priority | `p1` (most urgent) to `p4` | same |
| Project | `#Work`, `#Side Project` (existing projects only) | `#Maison` |
| Section | `/Errands` (a section of the project named, or of the page's project, else of the Inbox; unknown names stay in the title) | `/Papiers` |
| Labels | `@errands @calls` (created when missing) | `@courses` |
| Deadline | `{friday}`, `{Jan 20}` | `{15 mai}`, `{demain}` |
| Duration | `for 1h`, `for 45 min`, `for 1h30` | `pendant 2h`, `pendant 30 min` |
| Reminders | `!30min`, `!1h`, `!1h30`, `!2 days`, before the time of the task (`!0min`: at that time) | `!30min`, `!2 jours` |
| Dates | `today`, `tod`, `tonight`, `tomorrow`, `tmrw`, `day after tomorrow`, `monday`, `on fri`, `next monday`, `next week`, `next month`, `next year`, `this weekend`, `next weekend`, `end of month`, `in 3 days`, `in two weeks`, `Jan 15`, `15 January 2028`, `2027-01-20` | `aujourd'hui`, `auj`, `ce soir`, `demain`, `après-demain`, `lundi`, `lundi prochain`, `la semaine prochaine`, `le mois prochain`, `l'an prochain`, `ce week-end`, `le week-end prochain`, `fin du mois`, `dans 3 jours`, `le 3 janvier` |
| Numeric dates | day/month: `21/03`, `1/2/2028`, `5/3/28` | same |
| Times | `at 3pm`, `9:30`, `at 9`, `noon`, `midnight`, `12:30 p.m.` | `15h`, `14h30`, `à 9h`, `à 9`, `midi`, `minuit` |
| Recurrences | `every day`, `every 3 days`, `every other week`, `every weekday`, `every weekend`, `every mon, wed, fri`, `every other saturday`, `every 15th`, `every month on the 1st`, `the 1st of every month`, `every last friday`, `every first monday of the month`, `every last day of the month`, `every year on April 15`, `every March 3` | `tous les jours`, `tous les 2 jours`, `chaque jour ouvré`, `tous les week-ends`, `tous les lundis, mercredis et vendredis`, `toutes les 2 semaines`, `tous les mois le 5`, `chaque 1er du mois`, `le 20 de chaque mois`, `tous les derniers vendredis du mois`, `tous les ans le 15 mai` |
| From completion | `every! 2 weeks` | `tous les! 6 mois`, `chaque! mois` |
| Start and end of a series | `starting monday`, `from Feb 1`, `until Feb 23` | `à partir du 1er février`, `dès lundi`, `jusqu'au 23 février` |

Rules worth knowing:

- Dates are read in the user's zone (default Europe/Brussels); weeks start on Monday,
  numeric dates are day/month, a date already past this year means next year.
- A weekday alone means the coming one, today included; `next monday` is the Monday of
  next week. `next week` is next Monday, `next weekend` the Saturday after this one.
- A time without a date means today. Times are floating (`due_timezone` null): they
  follow the device's zone.
- A recurrence's first date is its first occurrence from the start date (today by
  default). The words as typed are kept in `recurrence_text`.
- `#Name` that matches no project stays in the title (`Pay #1 priority bill`). Labels
  and e-mail addresses do not mix: `boss@company.com` is not a label.
- A reminder needs a task with a time ("Call Ann tomorrow 15:00 !1h"). Without one, `!1h`
  stays in the title. Several can be given, up to 7 days before. They add to the
  [automatic reminder](notifications.md#automatic-reminder). `every! 3 days` keeps its meaning.
- Every element is masked once recognised, and what is left is the title.

## API

`POST /api/v1/quick-add/parse` previews without writing; `POST /api/v1/quick-add`
creates the task (201, same body as `POST /api/v1/tasks`). Both take:

```json
{"text": "Call Ann tomorrow at 3pm p1 @phone", "parse_dates": true, "ignored": [[0, 4]], "today": "2027-01-06"}
```

- `parse_dates: false` keeps every date, time and recurrence in the title.
- `ignored` lists `[start, end)` spans the user un-highlighted: they stay in the title.
- `today` overrides the reference day (tests, previews); by default it is today in the
  user's zone.
- `project_id` and `due_date` (creation only) apply when the sentence names no project
  or no date: the web app sends the open project, or today from the Today view.
  `due_time` applies when it names neither a date nor a time: the calendar sends the slot clicked.
  To parse, it is the time the task has already: the title of an open task sends it, so that
  `!30min` can be added there.

The preview returns the task fields, the resolved `project_id`, `new_labels` (labels
that creation would add) and `tokens`: each element found, with `kind`, `start`, `end`
(character offsets in `text`), the `text` matched and its `value`, for highlighting
while typing (SAI-02).

## Acceptance corpus

`api/tests/quickadd/corpus.yaml` holds 200 sentences (100 English, 100 French) with the
result a person expects, relative to Wednesday 6 January 2027. `test_corpus.py` fails
when fewer than 95 % of a language pass (V1.0 criterion). To see the failures:

```sh
cd api && uv run pytest tests/quickadd/test_corpus.py -s --no-cov
```

When a real sentence is misread, add it to the corpus first, then fix the grammar in
`dates.py`, `recurrence.py` or `parser.py`. Words of both languages live in
`lexicon.py`.
