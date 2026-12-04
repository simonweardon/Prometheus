const crypto = require('crypto');

const DEFAULT_TERMS = [
  {
    heading: 'Go-live & acceptance',
    body: 'The build is complete when you approve the final stage. Anything in the written scope that is not working is fixed at no extra cost.',
  },
  {
    heading: 'Your data',
    body: 'Your records, messages, and files remain yours. If service ends, we export them to you and delete our copies within 30 days.',
  },
  {
    heading: 'Ownership',
    body: 'The system is a custom build, proprietary to Prometheus Solutions Inc. You license it for as long as the monthly service is active.',
  },
  {
    heading: 'Cancellation',
    body: 'Either party may end the monthly service with 30 days’ written notice. The tools and accounts you already own stay as they are.',
  },
];

const DEFAULT_CHANGES = 'Small adjustments are included as the work proceeds. A change order, agreed in writing before the work begins, is required only for genuinely new scope, such as connecting a system this proposal does not name.';

const DEFAULT_NEEDS_INTRO = 'Connections are set up together on one short call. You approve each tool yourself, and any connection can be turned off later.';

function canonicalBody(proposal) {
  return {
    v: 1,
    title: proposal.title || '',
    subtitle: proposal.subtitle || '',
    prepared_for: proposal.prepared_for || '',
    client_email: proposal.client_email || '',
    problem_summary: proposal.problem_summary || '',
    work_items: (proposal.work_items || []).map((item) => ({
      area: item.area,
      how_handled: item.how_handled,
    })),
    stages: (proposal.stages || []).map((stage) => ({
      name: stage.name,
      window_label: stage.window_label || '',
      summary: stage.summary || '',
      approved_when: stage.approved_when || '',
      fee_cents: Number(stage.fee_cents) || 0,
    })),
    needs_intro: proposal.needs_intro || '',
    needs: (proposal.needs || []).map((need) => need.text),
    investment: {
      build_label: proposal.build_label || '',
      build_fee_cents: Number(proposal.build_fee_cents) || 0,
      build_detail: proposal.build_detail || '',
      monthly_label: proposal.monthly_label || '',
      monthly_cents: Number(proposal.monthly_cents) || 0,
      monthly_detail: proposal.monthly_detail || '',
      addon_note: proposal.addon_note || '',
    },
    terms: (proposal.terms || []).map((term) => ({
      heading: term.heading,
      body: term.body,
    })),
    changes_note: proposal.changes_note || '',
    source_pdf_sha256: proposal.source_pdf_sha256 || null,
  };
}

function contentHash(proposal) {
  return crypto.createHash('sha256').update(JSON.stringify(canonicalBody(proposal))).digest('hex');
}

function hasSubstance(proposal) {
  return Boolean(
    String(proposal.problem_summary || '').trim()
    || (proposal.work_items || []).length
    || (proposal.stages || []).length
    || proposal.source_pdf_sha256
  );
}

function nextStatus(current, substance) {
  if (current === 'signed' || current === 'void' || current === 'viewed' || current === 'sent') return current;
  return substance ? 'sent' : 'draft';
}

module.exports = {
  DEFAULT_TERMS,
  DEFAULT_CHANGES,
  DEFAULT_NEEDS_INTRO,
  canonicalBody,
  contentHash,
  hasSubstance,
  nextStatus,
};
