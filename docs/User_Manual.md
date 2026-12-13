# TINDA-PRICE Bagsakan · User manual

Version 2.0 · [Printable PDF](User_Manual.pdf) · [Quick start](New_User_Manual.md)

The examples use simulated prices. Screenshots show the desktop app with demonstration accounts.

1. [Find your way around](#1-find-your-way-around)
2. [Sign in and sign out](#2-sign-in-and-sign-out)
3. [Roles and permissions](#3-roles-and-permissions)
4. [Dashboard](#4-dashboard)
5. [Vendor Dashboard](#5-vendor-dashboard)
6. [Price Board](#6-price-board)
7. [Commodities](#7-commodities)
8. [Bagsakan Markets](#8-bagsakan-markets)
9. [Supply and Arrivals](#9-supply-and-arrivals)
10. [Price Submissions](#10-price-submissions)
11. [Price Alerts](#11-price-alerts)
12. [Market Reports](#12-market-reports)
13. [Price Forecasting](#13-price-forecasting)
14. [Market Comparison](#14-market-comparison)
15. [Supply & Market Insights](#15-supply--market-insights)
16. [Scenario Analysis](#16-scenario-analysis)
17. [Watchlist](#17-watchlist)
18. [Models and accuracy](#18-models-and-accuracy)
19. [Architecture](#19-architecture)
20. [Dataset](#20-dataset)
21. [Users](#21-users)
22. [Audit Trail](#22-audit-trail)
23. [My Profile](#23-my-profile)
24. [Public Price List](#24-public-price-list)
25. [Troubleshooting and FAQs](#25-troubleshooting-and-faqs)

## 1. Find your way around

**Access** — Everyone

Use TINDA-PRICE Bagsakan to look up wholesale prices, record market activity and explore estimates.

![Find your way around screen](manual/prices.jpg)

1. Open the address supplied by your market office. Choose Price List for a quick lookup or Sign in for work tools.
2. Check the date above the public list or beside Data as of in the sidebar. “Today” refers to the latest stored day.
3. Use the Market menu for records and Analysis for comparisons. Chapters 18–20 explain pages outside the menu.

**Example** — A shopper can check cabbage without signing in. A vendor who needs to report a price should go to chapter 5.

**What to expect** — The public list shows item cards. Signed-in users see a workspace tailored to their role. Demo prices are synthetic. Confirm actual prices before trading.

## 2. Sign in and sign out

**Access** — Everyone

Start a session under the right account so the app attributes your work correctly.

![Sign in and sign out screen](manual/login.jpg)

1. Enter your Username and Password and choose Sign in. Use the eye button to check typing only in private.
2. For practice, selecting a demo account signs you in immediately. Avoid recording real transactions under a shared name.
3. Check the name and role at the bottom of the sidebar. Open that account menu and choose Sign out when finished.

**Example** — To practice reviewing reports, select Market Price Monitor. To practice sending them, sign out and select Bagsakan Vendor.

**What to expect** — A monitor lands on Dashboard and a vendor on Vendor Dashboard. After signing out you should see the sign-in form again.

## 3. Roles and permissions

**Access** — All signed-in users

Identify the tools available to you before entering or reviewing records.

![Roles and permissions screen](manual/menu.jpg)

1. Read the role beneath your name. All three roles can browse prices, compare markets, use Watchlist and log arrivals.
2. Bagsakan Vendors submit prices and record arrivals for their assigned market. Market Price Monitors review reports, investigate alerts and run analyses.
3. Market Administrators also manage catalogs, alert rules, uploads, forecast updates and accounts. Open the account menu for Users and Audit Trail.

**Example** — A vendor who finds an incorrect market assignment should contact the administrator before submitting prices.

**What to expect** — Your sidebar matches your role. The administrator menu shown here has extra entries. Changing your display name does not change access.

## 4. Dashboard

**Access** — Monitors and administrators

Check whether prices have moved broadly before investigating a single item.

![Dashboard screen](manual/dashboard.jpg)

1. Open Dashboard. Read the Bagsakan Price Index and its update date. December 2024 is the baseline of 100.
2. Switch between 90D, 1Y and 2Y to see whether a movement is recent or part of a longer pattern.
3. Check the market selection and compare the daily arrow with the longer trend. Open Price board to look up a product.

**Example** — An index of 112.3 is 12.3% above the baseline. A separate rise of 2.2% describes only the last day.

**What to expect** — You can distinguish the overall price level from the daily change. A higher index does not mean every product rose.

## 5. Vendor Dashboard

**Access** — Bagsakan Vendors

Send a wholesale price range for verification by the market office.

![Vendor Dashboard screen](manual/vendor.jpg)

1. Check My market. Under Submit new price, choose the commodity and confirm the selling unit.
2. Enter Lowest price, Average price and Highest price in pesos. Use positive multiples of 0.25 and keep the average inside the range.
3. Select Submit price once. Look in Pending submissions before trying again. Ask the reviewer to correct any mistake.

**Example** — For three equal quantities sold at PHP 40, 42 and 44 per kg, enter 40, 42 and 44 respectively.

**What to expect** — The submission appears in your records. A reviewer must verify it before it updates the Price Board.

## 6. Price Board

**Access** — All signed-in users

Compare wholesale offers using the same unit and time period.

![Price Board screen](manual/board.jpg)

1. Open Price Board. Start with All markets (national), then select a category and commodity.
2. Check the period and sort by Lowest price or Largest price increase (7 days). Read the highlighted cheapest market for the item.
3. Select a row to inspect its history. For a file copy, use Download spreadsheet when available and check the downloaded columns and dates.

**Example** — For eggs, compare trays of 30. A quote of PHP 240 per tray works out to PHP 8 per egg.

**What to expect** — The selected rows reflect your filters. A national average may be higher than the highlighted market quote.

## 7. Commodities

**Access** — Everyone signed in can browse. Administrators manage records.

Find the right product and unit before using prices or forecasts.

![Commodities screen](manual/commodities.jpg)

1. Open Commodities. Filter by category and check Active, Archived or All. Open the matching item to inspect its details.
2. Administrators should check for duplicates before choosing Add commodity. Enter the name, category, code and unit. Check Status and submit the form.
3. To correct a product, use Edit and Save changes. Archive discontinued products only after checking the impact on the board.

**Example** — Look for Cabbage (Scorpio) under Highland Vegetables before creating another cabbage entry.

**What to expect** — An active item appears in the catalog. Archived items keep their history. A new product can lack the history needed for analytics.

## 8. Bagsakan Markets

**Access** — Everyone signed in can browse. Administrators manage records.

Confirm a trading location and its linked vendors.

![Bagsakan Markets screen](manual/markets.jpg)

1. Open Bagsakan Markets. Use Active or Inactive and match the location and code to the market name.
2. Open a market to inspect its details. Check the vendors and analytics columns before changing the record.
3. Administrators can select Add market, enter name, code, municipality or city, province and status, then submit. Use Edit and Save changes for corrections.

**Example** — Check that Balintawak refers to the Quezon City location before recording a delivery.

**What to expect** — An active market appears in the list. Deactivation hides it from comparisons and the board and blocks its vendors from submitting prices.

## 9. Supply and Arrivals

**Access** — All signed-in users. Vendors work within their market.

Log incoming goods and distinguish staff entries from the market feed.

![Supply and Arrivals screen](manual/supply.jpg)

1. Open Supply and Arrivals. Filter by market and commodity. Check existing entries to avoid recording the same delivery twice.
2. Select Add arrival. Confirm the market, commodity and arrival date. Enter Quantity, Unit and Source / origin, then select Add arrival in the form.
3. Check the row and converted kilograms. For an editable error, open the correction form and choose Save correction. Use Download spreadsheet for a copy.

**Example** — A delivery of four standard 50 kg sacks should appear as 200 kg. For another sack size, enter the actual weight in kilograms.

**What to expect** — The entry shows the correct date, product, market and quantity. Check the selected period if it is missing.

## 10. Price Submissions

**Access** — Monitors and administrators

Decide whether a vendor report is ready for the public board.

![Price Submissions screen](manual/submissions.jpg)

1. Choose Pending and Any check result. Compare each range with the expected price. Use Unusual or Suspicious to prioritize checks.
2. Confirm discrepancies with the vendor. For a typing error, choose Correct, fix the range, add a note and select Save correction. Recheck the status.
3. Choose Verify to publish a confirmed report or Reject to exclude an incorrect one. Check Verified or Rejected before repeating a decision.

**Example** — If the reported average is ten times the usual amount, check the unit and decimal point with the vendor before editing.

**What to expect** — Verified prices reach the board. Rejected reports stay out. The Audit Trail records review decisions.

## 11. Price Alerts

**Access** — Monitors and administrators. Administrators manage rules.

Investigate price or supply changes that crossed a monitoring threshold.

![Price Alerts screen](manual/alerts.jpg)

1. Select a time window and alert type. Check open events by severity. Ongoing means the event still applies on the latest day.
2. Compare the item with Price Board and Supply and Arrivals. Choose Mark reviewed for one event or select rows and use Mark selected as reviewed.
3. Administrators can use Add alert rule to set type, scope, threshold and window. For an existing rule, edit and select Save rule.

**Example** — If a supply decrease coincides with higher prices, check delivery records before attributing a cause.

**What to expect** — The event moves to Reviewed. This records your check without changing the price or stopping an ongoing event.

## 12. Market Reports

**Access** — Monitors and administrators

Produce a dated summary for a meeting or a spreadsheet for further work.

![Market Reports screen](manual/reports.jpg)

1. Open Market Reports. Choose a report type for daily, weekly or monthly prices, market comparisons, arrivals, forecasts or alerts.
2. Select the period and any relevant filters. Choose Create report. Review the dates, row count and table before distributing it.
3. Use Download spreadsheet for data or Print / Save as PDF for a formatted copy. In the print dialog choose a PDF destination and save.

**Example** — For a weekly meeting, choose Weekly Price Monitoring Report and a seven-day period. Confirm that the dates match the agenda.

**What to expect** — The preview and exported file should describe the intended report and period. Regenerate after changing filters.

## 13. Price Forecasting

**Access** — Monitors and administrators

Estimate the future wholesale price of one commodity at one market.

![Price Forecasting screen](manual/forecast.jpg)

1. Choose the commodity, market and forecasting method. Start with the method selected by the app for that pair.
2. Choose 7, 14 or 30 days and select Update forecast. Check the latest observed date and the average expected price for that horizon.
3. Scroll to Past prices and forecast. Compare the thick forecast line with the historical line. The shaded area shows uncertainty. Check Typical error before using BUY NOW, WAIT or HOLD.

**Example** — If a predicted 2% saving is smaller than the method’s typical 5% error, confirm the quote before delaying an order.

**What to expect** — The chart and advice refer to the selected item and market. The method table compares historical errors over 28 test days.

### Reading the forecast chart

![Forecast and recommendation](manual/chart.jpg)

Find the point where the historical line ends. The dates to its right are future estimates.

Use Show test guesses to compare earlier predictions with observed prices. Check whether the estimates tended to run high or low.

Read the recommendation alongside the likely range. HOLD in this example means the expected change is small. If a purchase is urgent, check the latest available quote.

## 14. Market Comparison

**Access** — All signed-in users

Rank markets by wholesale price for the same product and period.

![Market Comparison screen](manual/comparison.jpg)

1. Open Market Comparison and select a commodity. Choose 7 days, 30 days, 90 days or 1 year.
2. Read Cheapest market, Most expensive and Price difference. Check the ranked table for each market’s current price and period average.
3. Compare Today with the average before planning a trip. Multiply the per-unit difference by the order size and subtract extra travel costs.

**Example** — The sample cabbage averages are PHP 61.56 and 78.53 per kg. At 10 kg, the gap is PHP 169.70 before travel.

**What to expect** — The first-ranked market has the lowest period average. Today’s cheapest seller can differ.

## 15. Supply & Market Insights

**Access** — Monitors and administrators

Check whether the latest arrivals are unusual for a commodity.

![Supply & Market Insights screen](manual/insights.jpg)

1. Start with All commodities under Show commodity. Read Supply status and the two comparison columns.
2. Choose a product. Compare its latest 90 days with the preceding 90 days and with a typical 90-day period in the past year.
3. Read the price–supply correlation and market shares. A negative value means price and supply tended to move in opposite directions. Check individual deliveries in Supply and Arrivals.

**Example** — Arrivals 8% above typical qualify as High even if they fell from the previous quarter.

**What to expect** — High and Low reflect deviations of more than 5% above or below typical supply. A correlation alone cannot establish the cause of a change.

## 16. Scenario Analysis

**Access** — Monitors and administrators

Explore how an assumed change might affect prices or arrivals.

![Scenario Analysis screen](manual/scenarios.jpg)

1. Read the elasticity setting. It controls how strongly the simulated price responds to supply. Begin at the default of −0.30.
2. Enter a scenario name and commodity. Under What changes choose arrivals or price, enter a signed percentage in Size and select Add this scenario.
3. Compare Today, Estimated price and both impact columns. Look up the commodity in Data check. Use Remove for an unwanted row or Reset to default for elasticity.

**Example** — Try a 20% supply cut by entering −20 for arrivals. At the default setting the estimated price increases about 6.9%.

**What to expect** — A row appears in Compare scenarios. If the data does not confirm the assumption, treat the result as a what-if exercise. Recorded prices stay unchanged.

## 17. Watchlist

**Access** — All signed-in users

Track a personal buying or selling target for a specific market.

![Watchlist screen](manual/watchlist.jpg)

1. Choose a commodity and market. Check the unit before setting the price.
2. Select at or below for a buying ceiling, or at or above for a selling threshold. Enter Target in pesos in increments of 0.50.
3. Choose Save target price. Find the row and compare Now, Target and Status. Check the notification bell for triggered targets.

**Example** — With a ceiling of PHP 45/kg, PHP 45 and PHP 44 both meet your buying condition. PHP 46 does not.

**What to expect** — The target appears on your Watchlist. Expected estimates when the price may reach it. A prediction alone does not trigger the condition.

## 18. Models and accuracy

**Access** — Monitors and administrators. Administrators can update forecasts.

Check how the forecasting methods performed on historical data.

![Models and accuracy screen](manual/models.jpg)

1. While signed in, replace the part of the app address starting with # with #models and press Enter. If there is no #, append #models.
2. Compare Last trained with the latest price date. Read the holdout dates, then compare MAPE, the mean absolute percentage error. Lower values indicate smaller average percentage misses.
3. Compare interval coverage with the 80% target. If updated forecasts are needed, an administrator can choose Update all forecasts once and wait for training to finish.

**Example** — A MAPE of 5% means the absolute percentage misses averaged 5% on test days. Individual misses may be larger.

**What to expect** — The page lists the best method and test period. After a successful update check the training timestamp and data date again.

## 19. Architecture

**Access** — All signed-in users

Explore how the system connects business requirements, data and technical checks.

![Architecture screen](manual/architecture.jpg)

1. While signed in, replace the address suffix beginning with # with #architecture, or append it if absent. Press Enter.
2. Select a phase on the wheel. Read the panel beside it. Start with B for business activities or C for data and applications.
3. Open G to inspect compliance checks and H to examine change requests. Compare the detail with the counts at the top.

**Example** — When reviewing a requirement, identify its associated test and distinguish that link from a current passing test result.

**What to expect** — The selected phase changes the detail panel. An open change request describes proposed work.

## 20. Dataset

**Access** — All signed-in users can inspect data. Administrators upload files.

Check coverage and validate incoming price records.

![Dataset screen](manual/dataset.jpg)

1. Replace the signed-in address suffix beginning with # with #dataset, or append it if absent. Press Enter. Check Period, Completeness and missing fields.
2. For an authorized upload, prepare a CSV with date, market_code, commodity_code, price_low, price_high and price_avg. Use registered codes and check that the average lies within the range.
3. Under Upload dataset select the file and choose Check file. Review errors and duplicates. Only after confirming the count, choose Import for the new rows. Check Upload history.

**Example** — If the preview flags an unknown market code, correct the source file and check it again before importing.

**What to expect** — The history shows how many rows were imported. Existing rows are preserved. File validation alone does not save prices.

## 21. Users

**Access** — Market Administrators

Create an account with the correct permissions and market assignment.

![Users screen](manual/users.jpg)

1. Open your account menu at the bottom of the sidebar and choose Users. Check the list for an existing username.
2. Enter Username, Display name and a unique password of at least six characters. Choose the least privileged role that covers the work.
3. For a Bagsakan Vendor, choose the assigned market. Verify the selection before choosing Create account. Share access details privately.

**Example** — A stallholder at Balintawak needs Bagsakan Vendor with Balintawak selected. A reviewer needs Market Price Monitor.

**What to expect** — Find the username in the table and verify Name, Role and Market. Resolve any mismatch before handing over access.

## 22. Audit Trail

**Access** — Market Administrators

Trace who performed an action and when it happened.

![Audit Trail screen](manual/audit.jpg)

1. Open the account menu and select Audit Trail. Start with All activity to see recent entries.
2. Select a category such as Prices, Arrivals, Reports or Users. Compare When and User with the event you are investigating.
3. Read Action and Detail together. Cross-check the affected record on its own page. Return to All activity to see surrounding events.

**Example** — After generating a daily report, select Reports and look for report.generate with the corresponding row count.

**What to expect** — The table shows matching recent events. The view is limited to recent entries, so a missing older entry is inconclusive.

## 23. My Profile

**Access** — All signed-in users

Change your display name or password and confirm which account is active.

![My Profile screen](manual/profile.jpg)

1. Open your account menu and select My profile. Check the username and role shown under My Profile.
2. Edit Display name if needed. For a password change, enter Current password and a unique New password of at least six characters. Leave password fields empty for a name-only edit.
3. Select Save changes. Check the updated name. After a password change, sign out and sign back in with the new password.

**Example** — For a spelling correction, edit only Display name. Do not change shared demonstration credentials.

**What to expect** — The updated name appears on your profile. Your username, role and market assignment remain the same.

## 24. Public Price List

**Access** — Anyone, including visitors without an account

Look up wholesale prices and estimated neighborhood retail prices.

![Public Price List screen](manual/prices.jpg)

1. From the sign-in screen choose Price List. Check the date at the top and start with All markets (average).
2. Select a category and find the product card. Check its unit, wholesale price, weekly movement and Palengke estimate.
3. Open Prices at all 6 markets when available to compare locations. Select a specific market in the filter for local quotes. Use Sign in for account tools.

**Example** — In the sample, cabbage averages PHP 71.19/kg wholesale. The PHP 99 palengke estimate includes an estimated retail difference.

**What to expect** — The cards match your chosen market and category. A shop’s actual selling price may differ from the estimate.

## 25. Troubleshooting and FAQs

**Access** — Everyone

Use these checks before repeating an action or contacting the market office.

![Troubleshooting and FAQs screen](manual/login.jpg)

1. Cannot sign in? Check the username, Caps Lock and the password visibility setting in private. For a missing menu, compare your role with chapter 3. Chapters 18–20 use address suffixes.
2. Missing price or blank chart? Reset category and market filters, check Data as of and refresh. If numbers appear without a graph, ask support to check access to the chart library.
3. Unsure whether a save worked? Reopen the list and check its filters before trying again. For a missing vendor price, check Pending submissions and ask a reviewer to check Verified and Rejected.

**Example** — When requesting help, include the page, role, market, commodity, time and exact error message. Omit passwords and mask personal data in screenshots.

**What to expect** — Resume when the expected record or chart appears. If the issue persists, give the administrator the steps you followed so they can reproduce it.
