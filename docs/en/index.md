---
title: Token Calendar User Guide
description: A desktop app to manage your Claude Code, Codex and Gemini subscription limits with remaining amount, forecasts, daily budgets and per-model consumption rates
lang: en
---

[日本語](../) · [GitHub repository](https://github.com/AloneCraft/TokenCalender) · [**Download (Windows)**](https://github.com/AloneCraft/TokenCalender/releases/latest)

Token Calendar is a desktop app for tracking Claude Code, OpenAI Codex and Gemini (Antigravity) usage from your local logs. It shows token use in calendars and charts, plus the remaining quota and reset time for limits with official observations.

## Quick start

1. Download and run `Token-Calendar-Setup-x.y.z.exe` from **Assets** on [GitHub Releases](https://github.com/AloneCraft/TokenCalender/releases/latest). The Windows installer includes the runtime.
2. Open Token Calendar. It automatically imports Claude Code, Codex and Gemini logs from their default locations. The banner at the top shows progress on the first import.
3. Open **Calendar** to see daily usage. Select a day to see its breakdown by time of day and model.

This guide covers the current development version. [GitHub Releases](https://github.com/AloneCraft/TokenCalender/releases/latest) lists the published installer version.

| What you want to check | Where to look |
| --- | --- |
| Remaining quota and the next reset | [Limits](#limits-home-screen) |
| How much you used each day | [Calendar and Timeline](#calendar-timeline-analysis-estimate) |
| Usage over a date range or by model | [Using Analysis](#using-analysis) |
| Usage history or official quota is missing | [FAQ](#faq) |

> All screenshots in this guide use **demo mode (fictional data)**. They are not real usage.

## Contents

1. [Kinds of numbers](#kinds-of-numbers)
2. [Starting the app](#starting-the-app)
3. [Limits (home screen)](#limits-home-screen)
4. [Simulator](#simulator)
5. [Rates](#rates)
6. [Calendar, Timeline, Analysis, Estimate](#calendar-timeline-analysis-estimate)
   - [Using Analysis](#using-analysis)
7. [Settings](#settings)
8. [Getting Claude's official usage rate](#getting-claudes-official-usage-rate)
9. [FAQ](#faq)
10. [Limitations](#limitations)

## Kinds of numbers

The app never mixes numbers with different evidence. Use the tag next to each number:

| Tag | Meaning | Example |
| --- | --- | --- |
| **Official** | The usage rate published by Claude / Codex / Gemini, with the time it was observed | 55% remaining |
| **Plan** | A budget computed from the official value and the reserve you choose | 14.6% left today |
| **Estimate** | A projection from your past usage, shown as a range | 385–406 requests |

The app also shows **token counts** from your logs and an **API cost equivalent** (what the same tokens would cost on the API). The API cost equivalent is for reference only. It is not a bill and is not used for the subscription limit calculations.

## Starting the app

### From source (Windows)

1. Install [Node.js](https://nodejs.org/) 22.15 or later.
2. Clone the repository:

   ```bash
   git clone https://github.com/AloneCraft/TokenCalender.git
   ```

3. Double-click `run.bat` in the folder. The first run takes a few minutes to install dependencies.

On macOS / Linux (not yet verified):

```bash
npm ci && node node_modules/electron/install.js && npm run start
```

### First import

On first start, the app reads supported logs from the locations it detects, starting with the newest files. The banner at the top shows progress. Import time depends on the volume of logs and the speed of your storage.

On later launches, the app loads saved usage and quota observations from SQLite and imports new entries in the background. It skips imported files whose size and modification time are unchanged, and resumes reading appended files from the previous position. Saved history remains available after an original log is moved or deleted.

Your original logs are only read, never changed or deleted, and never sent anywhere.

## Limits (home screen)

![Limits dashboard](../images/en/dashboard.png)

The bar at the top shows the **limit most likely to stop your work**. If there are several windows (for example a 5-hour and a weekly window), it shows the one expected to run out first.

### The five numbers

| Item | What it tells you |
| --- | --- |
| Remaining (Official) | The official remaining amount. The observation time is shown at the top right; after 30 minutes it is marked "Stale" |
| Resets in (Official) | Time and date of the next reset |
| Left for today (Plan) | Today's budget minus what you used today. Shown in red as "over" when you exceed it |
| Expected left at reset (Estimate) | What should be left at reset based on past weeks, and the chance it lasts until reset |
| Work you can still do (Estimate) | Requests left with your current model and effort, and hours of work at your usual pace |

### Advice lines

Below the numbers, short lines explain, with reasons:

- when you are expected to hit the limit
- when you would hit it if the last 24 hours' pace continued
- whether you exceeded today's budget
- how much per day (and how many requests) keeps you within the limit until reset
- whether there is room for higher effort on important work

### This cycle so far and outlook (chart)

| Line | Meaning |
| --- | --- |
| Official usage (thick line) | Official values so far this cycle |
| Following the budget (dashed) | Usage if you spend each day's budget exactly |
| Forecast (median) / Forecast range (dotted) | Projection from past weeks |
| If recent pace continues | The last 24 hours' pace without breaks |
| Limit / Target | 100% and 100% minus your reserve |

### Daily budget

What remains until reset, minus your reserve, spread over the days by your weekday usage pattern (changeable in Settings). Today's row also shows what you used today.

### Requests left by model and effort

How many requests you can still make with each combination. "Now" marks the combination you used most in the last 24 hours. "vs. baseline" compares per-request consumption with the baseline combination.

## Simulator

Open "What if you change how you work" at the bottom of the dashboard.

![Simulator](../images/en/simulator.png)

Change the model and effort, requests per day, work days and hours, and the projection until reset is recalculated immediately. If you would hit the limit, it shows when.

"If the last 7 days of work had used another combination" estimates consumption if the same number of tokens had been used with another combination. Different models need different numbers of tokens, so treat it as a rough guide.

## Rates

Select "Rates" on the left.

![Rates](../images/en/rates.png)

Pick a period (last 2/4/8/12 weeks or specific dates). The app matches how the official usage rate rose with your log usage over the same time, and estimates how much each combination consumes. **To estimate a specific period, choose it here.**

| Column | Meaning |
| --- | --- |
| Per request / per 1M tokens / per session | How many percent of the limit is used. Ranges in [ ] are 10–90% |
| Status | "Measured" means 3+ intervals and 10+ points in total; otherwise "Tentative" |
| Input / cache / output coefficients | Consumption by token type. "Unknown" if there are too few intervals or the three amounts always move together |
| Intervals / total change | Number of intervals used and the total rise in usage rate |

Only periods where one combination made up at least 85% of usage are used, because consumption cannot be separated when several models were mixed.

## Calendar, Timeline, Analysis, Estimate

![Calendar](../images/en/calendar.png)

- **Calendar**: daily usage as bars in a monthly calendar. "Cumulative within reset cycle" shows the running total that returns to 0 at each weekly reset. Select a day for details by hour and by model. The right column shows recent usage and the official limits.
- **Timeline**: days in one continuous row, in N-day, 5-hour or calendar-week steps. The top chart shows usage per interval; the bottom shows the cumulative total that returns to 0 at resets.

![Timeline](../images/en/timeline.png)

- **Analysis** shows usage, usage share, and other patterns for a selected period. [Using Analysis](#using-analysis)
- **Estimate**: official usage overlaid with log usage, and an estimate of the whole weekly window in tokens and API cost equivalent, with the intervals used and excluded (with reasons).

### Using Analysis

To compare daily Claude Code, Codex and Gemini usage, follow these steps.

1. Open **Analysis**. In the toolbar, select **All**, **Tokens**, and **By provider**. Choose **API cost equivalent** to see the estimated API cost.
2. Select **Usage per interval**, choose a start and end date, and set the step to **1 day**.
3. Use the toolbar to filter by model or project. When the query completes, the chart and its period total appear.
4. Choose the chart's export button to save the data as CSV.

The chart area shows a loading indicator during the first calculation. A completed result can appear while the background import is still running, then update as more data arrives.

## Settings

![Settings](../images/en/settings.png)

| Item | Description |
| --- | --- |
| Language | Follow the OS language or pick one from the list. The app uses English when the OS language is unsupported |
| Time zone / week start | Day boundaries and calendar layout |
| Currency / exchange rate | Display of the API cost equivalent (USD / JPY) |
| Amount to keep at reset | Suggested: 10% for safety, 5% for balance, 0–2% to use it all |
| Weekday weights for the daily budget | Automatic (from past usage) or manual (0 = no work that day) |
| Demo mode | Try the app with fictional data. Never mixed with real data |
| Export / import | Export events, daily totals and official usage as CSV / JSON; import exports from another device |
| Delete app data | Deletes only the app's own database, never your original logs |

## Getting Claude's official usage rate

Codex writes the official usage rate into its logs, so it is imported automatically. Claude Code does not, so use one of these:

1. **Status line link (optional)**: on the Sources page, review the change under "Claude status line link" and enable it. Only the usage rate and reset time are passed from the Claude Code status line. Your settings are backed up and restored when you remove the link.
2. **Manual entry**: on the Estimate page, enter the usage rate and reset time shown on the official page under "Manually recorded usage rates".

Until an official value exists, Claude's remaining amount and forecasts are shown as unknown. The app never invents numbers.

## FAQ

### Claude Code or Codex history is missing

Open **Sources** and check the provider's folder and its status. For logs stored elsewhere, use **Add folder**. For Claude Code, select `projects` or its parent configuration folder. For Codex, select the `CODEX_HOME` folder containing `sessions`. If the files are present and the history is still missing, choose **Rescan**.

### Claude tokens appear, but the official quota is missing

Token counts come from local logs. Official usage comes from the status line link or manual entry. A configured link displays the official value as soon as Claude Code sends it. You can enter the value from the official usage page while you wait. [Set up the status line link or enter a value manually](#getting-claudes-official-usage-rate)

**Some numbers show "—" or "Unknown".**
There is no official usage rate yet, or not enough intervals for an estimate. Estimates appear as you keep using the tools.

**Is the API cost equivalent my bill?**
No. It is what the same tokens would cost at API prices, for reference.

**How accurate is the forecast?**
It assumes this week goes like your past weeks. With few past weeks, no probability is shown. Weeks whose records end early, and weeks that were already at the limit at the same point, are not used.

**What about usage on another computer or the web?**
It is not in this computer's logs, so it is not counted as usage. It does raise the official usage rate, so such periods are counted as "without local usage" and excluded from estimates.

**Where is my data stored?**
In an SQLite file in the app's data folder (`%APPDATA%\Token Calendar` on Windows). The location is shown under "Data" in Settings.

## Limitations

- How subscription consumption is calculated is not public. Rates and forecasts are estimates from how the official usage rate rises, not official limits.
- Rates for the 5-hour window only make sense if that window is recorded (some Codex plans do not report it).
- Plan comparison covers Codex only and needs records from before and after a plan change (shown on the "Estimate" page).
- Notifications and after-the-fact evaluation of forecasts are not available yet.
- Verified on Windows 11 (x64). macOS and Linux builds are configured but not verified.

## Gemini in Google Antigravity

The app reads Gemini generation metadata from the App, IDE and CLI conversation databases. Copies count once, under the source imported first. Select Gemini on the dashboard to see the breakdown by source. The All filter includes all three providers.

To fetch missing or stale quota readings, enable Settings → Gemini · Antigravity. This option defaults to off. It uses the signed-in [official CLI](https://antigravity.google/docs/cli/commands/usage/) in `~/.gemini/bin` at most once every five minutes. Token Calendar passes no chat content or usage history to the command. Manual entry uses the percentage **used**, so enter 20% for 80% remaining.
