const { parseDollars, parseQuantity } = require('./money');

function many(body, key) {
  const value = body[key];
  if (value == null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function cleanLine(value, max) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .replace(/[ \t]+/g, ' ')
    .slice(0, max);
}

function cleanBlock(value, max) {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, max);
}

function parseClient(body) {
  const client = {
    name: cleanLine(body.name, 160),
    email: cleanLine(body.email, 180).toLowerCase(),
    company: cleanLine(body.company, 160),
    phone: cleanLine(body.phone, 40),
    address: cleanBlock(body.address, 500),
    status: ['lead', 'active', 'paused', 'past'].includes(body.status) ? body.status : 'lead',
  };
  const errors = [];
  if (client.name.length < 2) errors.push('Enter the client’s name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email)) errors.push('Enter a valid client email.');
  return { client, errors };
}

function parseProposal(body) {
  const errors = [];
  const client = {
    name: cleanLine(body.client_name, 160),
    email: cleanLine(body.client_email, 180).toLowerCase(),
    company: cleanLine(body.client_company, 160),
    phone: cleanLine(body.client_phone, 40),
  };
  if (client.name.length < 2) errors.push('Enter the client’s name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email)) errors.push('Enter a valid client email.');

  const title = cleanLine(body.title, 180);
  if (title.length < 2) errors.push('Enter a proposal title.');

  const build = parseDollars(body.build_fee, 'Build fee');
  if (build.error) errors.push(build.error);
  const monthly = parseDollars(body.monthly_fee, 'Monthly license');
  if (monthly.error) errors.push(monthly.error);

  const areas = many(body, 'work_area');
  const hows = many(body, 'work_how');
  const workItems = [];
  const workCount = Math.max(areas.length, hows.length);
  if (workCount > 40) errors.push('Too many work rows.');
  for (let i = 0; i < workCount; i += 1) {
    const area = cleanLine(areas[i], 120);
    const how = cleanBlock(hows[i], 2000);
    if (!area && !how) continue;
    if (!area || !how) errors.push('Each work row needs an area and a description.');
    else workItems.push({ area, how_handled: how });
  }

  const stageIds = many(body, 'stage_id');
  const stageNames = many(body, 'stage_name');
  const stageWindows = many(body, 'stage_window');
  const stageSummaries = many(body, 'stage_summary');
  const stageApproved = many(body, 'stage_approved');
  const stageFees = many(body, 'stage_fee');
  const stageCount = Math.max(stageNames.length, stageSummaries.length, stageWindows.length, stageApproved.length, stageFees.length);
  if (stageCount > 20) errors.push('Too many stages.');
  const stages = [];
  for (let i = 0; i < stageCount; i += 1) {
    const name = cleanLine(stageNames[i], 120);
    const windowLabel = cleanLine(stageWindows[i], 80);
    const summary = cleanBlock(stageSummaries[i], 2000);
    const approvedWhen = cleanBlock(stageApproved[i], 500);
    const feeRaw = stageFees[i];
    const blank = !name && !windowLabel && !summary && !approvedWhen && !String(feeRaw || '').trim();
    if (blank) continue;
    if (!name) {
      errors.push('Each stage needs a name.');
      continue;
    }
    const fee = parseDollars(feeRaw, `Stage “${name}” fee`);
    if (fee.error) errors.push(fee.error);
    const id = Number(stageIds[i]);
    stages.push({
      id: Number.isInteger(id) && id > 0 ? id : null,
      name,
      window_label: windowLabel,
      summary,
      approved_when: approvedWhen,
      fee_cents: fee.cents || 0,
    });
  }

  const needTexts = many(body, 'need');
  if (needTexts.length > 40) errors.push('Too many checklist items.');
  const needs = needTexts
    .map((text) => cleanLine(text, 300))
    .filter(Boolean)
    .map((text) => ({ text }));

  const headings = many(body, 'term_heading');
  const bodies = many(body, 'term_body');
  const termCount = Math.max(headings.length, bodies.length);
  if (termCount > 20) errors.push('Too many terms.');
  const terms = [];
  for (let i = 0; i < termCount; i += 1) {
    const heading = cleanLine(headings[i], 120);
    const termBody = cleanBlock(bodies[i], 2000);
    if (!heading && !termBody) continue;
    if (!heading) {
      errors.push('Each term needs a heading.');
      continue;
    }
    terms.push({ heading, body: termBody });
  }

  const fields = {
    title,
    subtitle: cleanLine(body.subtitle, 180),
    prepared_for: cleanLine(body.prepared_for, 180) || client.company || client.name,
    problem_summary: cleanBlock(body.problem_summary, 8000),
    needs_intro: cleanBlock(body.needs_intro, 2000),
    build_label: cleanLine(body.build_label, 120) || 'Full Build-Out',
    build_fee_cents: build.cents || 0,
    build_detail: cleanBlock(body.build_detail, 1000),
    monthly_label: cleanLine(body.monthly_label, 120) || 'Monthly License & Service',
    monthly_cents: monthly.cents || 0,
    monthly_detail: cleanBlock(body.monthly_detail, 1000),
    addon_note: cleanBlock(body.addon_note, 1000),
    changes_note: cleanBlock(body.changes_note, 2000),
    terms,
  };

  return { errors, client, fields, workItems, stages, needs };
}

function parseSigner(body) {
  const signer = {
    name: cleanLine(body.signer_name, 160),
    title: cleanLine(body.signer_title, 120),
    company: cleanLine(body.signer_company, 160),
    email: cleanLine(body.signer_email, 180).toLowerCase(),
    agreed: body.agree === 'on' || body.agree === 'true' || body.agree === '1',
  };
  const errors = [];
  if (signer.name.length < 3 || !/\s/.test(signer.name)) errors.push('Enter your full name.');
  if (signer.title.length < 2) errors.push('Enter your title.');
  if (signer.company.length < 2) errors.push('Enter your company.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signer.email)) errors.push('Enter a valid email.');
  if (!signer.agreed) errors.push('Check the box to agree to the proposal.');
  return { signer, errors };
}

function parseInvoice(body) {
  const errors = [];
  const due = String(body.due_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) errors.push('Enter a due date.');
  const status = body.inv_status === 'draft' ? 'draft' : 'open';
  const notes = cleanBlock(body.notes, 2000);
  const stageId = Number(body.stage_id);
  const descriptions = many(body, 'line_desc');
  const quantities = many(body, 'line_qty');
  const amounts = many(body, 'line_amount');
  const count = Math.max(descriptions.length, quantities.length, amounts.length);
  if (count > 30) errors.push('Too many line items.');
  const lines = [];
  for (let i = 0; i < count; i += 1) {
    const description = cleanLine(descriptions[i], 240);
    const qtyRaw = quantities[i];
    const amountRaw = amounts[i];
    const blank = !description && !String(qtyRaw || '').trim() && !String(amountRaw || '').trim();
    if (blank) continue;
    if (!description) {
      errors.push('Each line item needs a description.');
      continue;
    }
    const qty = parseQuantity(qtyRaw || '1');
    if (qty.error) errors.push(qty.error);
    const amount = parseDollars(amountRaw, `“${description}” price`);
    if (amount.error) errors.push(amount.error);
    if (!qty.error && !amount.error) {
      lines.push({
        description,
        quantity: qty.quantity,
        unit_amount_cents: amount.cents || 0,
      });
    }
  }
  if (!lines.length) errors.push('Add at least one line item.');
  return {
    errors,
    invoice: {
      due_date: due,
      status,
      notes,
      stage_id: Number.isInteger(stageId) && stageId > 0 ? stageId : null,
      billing_month: /^\d{4}-(0[1-9]|1[0-2])$/.test(body.billing_month || '') ? body.billing_month : null,
      lines,
    },
  };
}

function parseWork(body) {
  const errors = [];
  const entryDate = String(body.entry_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) errors.push('Enter the date of the work.');
  const description = cleanBlock(body.description, 4000);
  if (description.length < 2) errors.push('Describe the work.');
  const allowed = new Set(['note', 'in_progress', 'done', 'blocked']);
  const status = allowed.has(body.entry_status) ? body.entry_status : 'done';
  let hours = null;
  const hoursRaw = String(body.hours || '').trim();
  if (hoursRaw) {
    if (!/^\d+(\.\d{1,2})?$/.test(hoursRaw) || Number(hoursRaw) > 1000) errors.push('Hours should look like 2 or 2.5.');
    else hours = Number(hoursRaw);
  }
  return { errors, entry: { entry_date: entryDate, description, hours, status } };
}

module.exports = {
  parseClient,
  cleanBlock,
  parseProposal,
  parseSigner,
  parseInvoice,
  parseWork,
  cleanLine,
};
