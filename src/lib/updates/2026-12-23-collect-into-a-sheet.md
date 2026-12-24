---
mdpubs: bzcGwjkc6EDbJCcwFxGJJ
title: Collect monthly numbers from many people, straight into one sheet
date: 2026-12-23
time: '09:30'
summary: Point a form's grid at a sheet. Each person sees only their own rows, and what they send lands in the sheet.
mdpubs-comments: true
---

![From a sheet, to a form, to one person's answers landing in the sheet](https://img.mdpubs.com/updates/2026-12-23-collect.mp4)

Every month I need the same twenty numbers from eight people. Electricity from facilities, headcount from HR, fuel from logistics.

Emailing one spreadsheet around means eight copies and one afternoon merging them.

## How it works

1. In your sheet, put each person's email in the **Owner** column of the rows they fill.
2. Click **Ask people with a form** in the sheet's Collect panel. It makes a form and opens its invite box with every owner already filled in.
3. Send it.

Each person opens their link and sees only their own rows, with what they reported last month beside each one. They type this month's numbers, or fill them from their own Excel file, and send.

The numbers go straight into the sheet, in the right month's column. The sheet's totals update, and its history shows who sent what.

## The month picks itself

A form fills the first month where that person still has an empty cell. To pin it, add `period: Feb` under the grid question.

## Nobody sees anyone else's rows

The rows only show for someone whose email is proven: an invite link, a signed-in account or their own edit link. Anyone could type an email into a box, and last month's numbers aren't for them.

A number that starts with `=` is saved as text, so nobody can write a formula that reads other people's rows.

## Who still owes numbers

The sheet's Collect panel shows each owner's progress for the month you pick. The form's inbox shows who was invited, who answered, and has a **Remind** button for the rest.

## For your AI

Add `sheet: <sheet id>` to a grid question in `publish_form`, then `send_form_invites`. Read the results with `get_document` on the sheet.
