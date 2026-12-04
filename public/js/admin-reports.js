const pendingReports = document.getElementById('pendingReports');
const reviewMessage = document.getElementById('reviewMessage');
const pageStatus = document.getElementById('pageStatus');
const pageSize = 20;
let offset = 0;
let total = 0;

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
}[character]));

async function request(path, options = {}) {
    const response = await fetch(path, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        ...options
    });

    if (response.status === 401) {
        window.location.href = '/login';
        throw new Error('Please sign in again.');
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.error || data.message || 'Request failed.');
    }

    return data;
}

function showMessage(message, type) {
    reviewMessage.textContent = message;
    reviewMessage.className = `review-message ${type}`;
}

function renderReport(report) {
    const observed = new Date(report.observed_at).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila'
    });
    const submitted = new Date(report.created_at).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila'
    });
    const location = report.address
        ? escapeHtml(report.address)
        : `${Number(report.latitude).toFixed(5)}, ${Number(report.longitude).toFixed(5)}`;

    return `<article class="pending-report" data-report-id="${escapeHtml(report.id)}">
        <div class="report-meta">
            <span>${escapeHtml(report.report_type.replace(/_/g, ' '))}</span>
            <span>Severity: ${escapeHtml(report.severity)}</span>
            <span>Submitted by ${escapeHtml(report.reporter_username)}</span>
        </div>
        <h2>${escapeHtml(report.title)}</h2>
        <p>${escapeHtml(report.description)}</p>
        <div class="report-meta">
            <span>Observed: ${escapeHtml(observed)}</span>
            <span>Submitted: ${escapeHtml(submitted)}</span>
        </div>
        <p class="report-location">Location: ${location}</p>
        <label>
            <span>Rejection note (required when rejecting)</span>
            <textarea class="review-reason" maxlength="500" placeholder="Explain why this report cannot be verified."></textarea>
        </label>
        <div class="review-actions">
            <button class="reject-report" type="button" data-decision="rejected">Reject</button>
            <button class="verify-report" type="button" data-decision="verified">Verify report</button>
        </div>
    </article>`;
}

async function loadPendingReports() {
    pendingReports.innerHTML = '<p>Loading pending reports…</p>';

    try {
        const result = await request(
            `/api/admin/reports/pending?limit=${pageSize}&offset=${offset}`
        );
        total = result.total;
        pendingReports.innerHTML = result.reports.length
            ? result.reports.map(renderReport).join('')
            : '<article class="pending-report"><p>No pending reports to review.</p></article>';

        const first = total === 0 ? 0 : offset + 1;
        const last = Math.min(offset + pageSize, total);
        pageStatus.textContent = `${first}–${last} of ${total}`;
        document.getElementById('previousPage').disabled = offset === 0;
        document.getElementById('nextPage').disabled = offset + pageSize >= total;
    } catch (error) {
        pendingReports.innerHTML = '';
        showMessage(error.message, 'error');
    }
}

pendingReports.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-decision]');
    if (!button) return;

    const card = button.closest('[data-report-id]');
    const decision = button.dataset.decision;
    const reason = card.querySelector('.review-reason').value.trim();

    if (decision === 'rejected' && reason.length < 5) {
        showMessage('Add a rejection note of at least 5 characters.', 'error');
        card.querySelector('.review-reason').focus();
        return;
    }

    card.querySelectorAll('button').forEach((action) => { action.disabled = true; });
    reviewMessage.className = 'review-message hidden';

    try {
        const result = await request(
            `/api/admin/reports/${encodeURIComponent(card.dataset.reportId)}/review`,
            {
                method: 'PATCH',
                body: JSON.stringify({ decision, reason })
            }
        );
        showMessage(result.message, 'success');

        if (offset > 0 && offset >= total - 1) {
            offset = Math.max(0, offset - pageSize);
        }

        await loadPendingReports();
    } catch (error) {
        card.querySelectorAll('button').forEach((action) => { action.disabled = false; });
        showMessage(error.message, 'error');
    }
});

document.getElementById('previousPage').addEventListener('click', () => {
    offset = Math.max(0, offset - pageSize);
    loadPendingReports();
});

document.getElementById('nextPage').addEventListener('click', () => {
    if (offset + pageSize < total) {
        offset += pageSize;
        loadPendingReports();
    }
});

document.getElementById('logoutButton').addEventListener('click', async () => {
    try {
        await fetch('/auth/logout', {
            method: 'POST',
            credentials: 'same-origin'
        });
    } finally {
        window.location.href = '/login';
    }
});

loadPendingReports();
