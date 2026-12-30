# Trade Hour Tracking

A local browser app for estimating and tracking trade hours by week or month.

## Open it

Double-click `index.html`, or from this folder run:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

Works in a current browser on Mac and Windows. No install step.

## Use it

1. Enter the project name, square footage, duration, weeks or months, and start date.
2. For each trade, enter the work code, trade hours, start period, and time on site.
3. Estimated period values fill automatically.
4. Type actual values in the outlined ACT cells as they are reported.
5. Use **Save project** to write the current project to a `.json` file. Saving the same project again overwrites that file. **Open** loads a saved project, and **Export Excel** makes a spreadsheet copy.
6. Expand **General notes for use** at the top of the page. **Work codes** still open from the trade schedule.

**Load sample** opens a generic sample project. The page starts on a new blank project. After you enter project or trade values, **New** switches to **Current**. **Load sample** keeps your current project, and **Current** brings it back with the results you entered. The first trade row shows example values in the empty cells.

## First-version formulas

Estimated curves come from the R3 Trade Day Tracking Log:

- `CON` spreads trade hours evenly across time on site.
- `LATE`, `MED`, and `EARLY` use the workbook polynomial curves, then scale so the periods add up to the entered trade hours.
- Density for months is `duration * SF / (0.046243 * total trade hours)`.
- Density for weeks is `SF / ((total trade hours * 8) / (duration * 40))`.

These curves can be replaced later.
