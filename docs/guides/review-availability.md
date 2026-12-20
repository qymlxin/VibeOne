# Know who can sign a design, code review or acceptance

[简体中文](review-availability.zh-CN.md) · [Workflow](workflow.md) · [Review findings](review-threads.md) · [Decision rules](../design/delivery/review-availability.md)

An administrator built part of an export. The only other reviewer has left. With independent review enabled, submitting the code can leave the team without an eligible signer. Check the people in the submission dialog before sending the work.

## Check eligibility

1. Choose **提交方案** or **提交代码评审**. The summary assumes you are the submitter. Expand **预计可签署** or **预计无人可签署** to check the current rule and see which project reviewers could sign. You can cancel to coordinate with the team. The panel sends no invitation or approval.
2. After submission, open the requirement. The row above the tab contents shows the actual review or acceptance stage and eligible people. Expand it for member IDs and conflicts. For more than eight people, search by name or ID, or use the page buttons. Search and paging leave the submission form open.
3. When the project enables `separateReviews`, the submitter always stands aside. The current design author must also stand aside for design review. Anyone who completed a current task must stand aside for code review and acceptance. These restrictions include administrators. Otherwise the current reviewers and administrators are eligible. A conflicted reviewer can still return work under the existing rules.

## When nobody can sign

- Before submission, the panel may offer a colleague who can submit the work and identify who would then be eligible. A change of submitter cannot make an author or task finisher independent. Coordinate separately and have the other person review and submit from their own account.
- If no alternative works or the review has already started, contact the named project administrator. Administrators can choose **查看成员与权限** on a live review. Check membership and grant the reviewer role only to an authorized independent colleague. For an enterprise or configuration-managed account, use the identity or instance administrator. A pending local invitation counts only after redemption.
- If membership cannot be refreshed, use **重新读取名单**. If the requirement changes while the submission dialog is open, close it and check the latest work before sending. A withdrawn requirement has no active review panel.

Eligibility alone does not approve anything. Resolve outstanding [findings](review-threads.md), finish required acceptance checks and observe active AI execution restrictions. The service checks authorization on each decision. Deployment and rollback approvals keep their separate rules.
