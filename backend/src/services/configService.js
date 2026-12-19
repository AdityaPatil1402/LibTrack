export const settings = Object.freeze({
  max_active_issues:5,loan_period_days:14,renewal_period_days:14,max_renewals_per_issue:1,
  fine_per_day_inr:10,library_timezone:'Asia/Kolkata',session_inactivity_minutes:30
});
export async function getCirculationConfig() {
  return {maxActiveIssues:settings.max_active_issues,loanPeriodDays:settings.loan_period_days,
    renewalPeriodDays:settings.renewal_period_days,finePerDayInr:settings.fine_per_day_inr,timezone:settings.library_timezone};
}
