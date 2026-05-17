const API_BASE_URL = "http://localhost:5000/api";
const socket = io("http://localhost:5000");

let sessionStartTime = parseInt(localStorage.getItem("adminSessionStart") || Date.now());
const SESSION_DURATION = 5 * 60 * 1000; // 5 minutes
let revenueChart, categoryChart;

// --- Initialize ---
document.addEventListener('DOMContentLoaded', () => {
    checkAdminSession();
    updateTheme();
    loadDashboardStats();
    initCharts();
    setupSocketListeners();
    setInterval(updateSessionTimer, 1000);

    // Auto-refresh stats every 30 seconds
    setInterval(loadDashboardStats, 30000);
});

// --- Session Management ---
function checkAdminSession() {
    const adminUser = localStorage.getItem("adminUser");
    if (!adminUser) {
        window.location.href = "/role.html";
    }
    document.getElementById("adminName").textContent = adminUser;
}

function updateSessionTimer() {
    const now = Date.now();
    const elapsed = now - sessionStartTime;
    const remaining = Math.max(0, SESSION_DURATION - elapsed);
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    document.getElementById("sessionTimer").textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;
    if (remaining === 0) logout();
}

function logout() {
    if (confirm("Are you sure you want to logout?")) {
        localStorage.removeItem("adminUser");
        localStorage.removeItem("adminSessionStart");
        localStorage.removeItem("adminIsActive");
        window.location.href = "/role.html";
    }
}

function goToMarketplaceAsAdmin() {
    const adminUser = localStorage.getItem("adminUser");
    if (!adminUser) return;

    const adminProfile = {
        id: "admin-" + Date.now(),
        username: adminUser,
        fullName: "System Administrator",
        email: "admin@auctionhub.com",
        role: "admin",
        isAdmin: true
    };

    localStorage.setItem("auctionUser", JSON.stringify(adminProfile));
    localStorage.setItem("userRole", "admin");
    window.location.href = "/buyer.html";
}

// --- Navigation ---
function switchTab(tabId) {
    document.querySelectorAll('.page-tab').forEach(tab => tab.classList.remove('active'));
    document.querySelectorAll('.nav-link').forEach(link => link.classList.remove('active'));

    document.getElementById(`${tabId}-tab`).classList.add('active');
    event.currentTarget.classList.add('active');

    const titles = {
        'dashboard': 'Admin Overview',
        'users': 'User Management',
        'auctions': 'Auction Control',
        'reports': 'Sales Reports',
        'announcements': 'Post Announcement',
        'logs': 'System Activity',
        'help-desk': 'Help Desk Support'
    };
    document.getElementById('page-title').textContent = titles[tabId];

    if (tabId === 'users') loadUsers();
    if (tabId === 'auctions') loadAuctions('all');
    if (tabId === 'logs') loadLogs();
    if (tabId === 'help-desk') loadTickets();
}

// --- Help Desk Logic ---
async function loadTickets() {
    const tbody = document.getElementById('ticketsBody');
    if (!tbody) return; // Guard clause
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px;">Loading...</td></tr>';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/support`);
        const tickets = await res.json();

        if (tickets.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px;">No support tickets found.</td></tr>';
            return;
        }

        tbody.innerHTML = tickets.map(t => `
            <tr style="border-bottom:1px solid #f9f9f9;">
                <td style="padding:15px;">#${t.id}</td>
                <td style="padding:15px;">
                    <strong>${t.username}</strong><br>
                    <span style="font-size:12px; color:#888;">${t.email}</span>
                </td>
                <td style="padding:15px;">
                    <span style="background:${getCategoryColor(t.category)}; color:white; padding:2px 8px; border-radius:12px; font-size:11px;">${t.category}</span>
                </td>
                <td style="padding:15px; font-size:13px; max-width:300px;">${t.message}</td>
                <td style="padding:15px;">
                    <span style="
                        padding: 4px 10px; border-radius: 4px; font-weight: 600; font-size: 12px;
                        background: ${t.status === 'Open' ? '#fee2e2' : '#d1fae5'};
                        color: ${t.status === 'Open' ? '#ef4444' : '#059669'};
                    ">${t.status}</span>
                </td>
                <td style="padding:15px; font-size:12px; color:#666;">${new Date(t.created_at).toLocaleString()}</td>
                <td style="padding:15px;">
                    ${t.status === 'Open' ?
                `<button onclick="resolveTicket(${t.id})" style="background:#10b981; color:white; border:none; padding:6px 12px; border-radius:4px; cursor:pointer;">Resolve</button>`
                : '<span style="color:#aaa;">-</span>'}
                </td>
            </tr>
        `).join('');

    } catch (err) {
        console.error("Error loading tickets:", err);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:red;">Error loading tickets.</td></tr>';
    }
}

function getCategoryColor(cat) {
    const colors = {
        'Report Fraud': '#ef4444',
        'Payment & Refunds': '#f59e0b',
        'Bidding Issue': '#3b82f6'
    };
    return colors[cat] || '#64748b';
}

window.resolveTicket = async function (id) {
    if (!confirm("Mark this ticket as Resolved?")) return;

    try {
        const res = await fetch(`${API_BASE_URL}/admin/support/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'Resolved' })
        });
        if (res.ok) {
            loadTickets(); // Refresh
        }
    } catch (err) {
        alert("Error resolving ticket");
    }
};

// --- Charts ---
function initCharts() {
    const ctx1 = document.getElementById('revenueChart').getContext('2d');
    revenueChart = new Chart(ctx1, {
        type: 'line',
        data: {
            labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
            datasets: [{
                label: 'Revenue (₹)',
                data: [0, 0, 0, 0, 0, 0, 0],
                borderColor: '#6366f1',
                tension: 0.4,
                fill: true,
                backgroundColor: 'rgba(99, 102, 241, 0.1)'
            }]
        },
        options: { responsive: true, plugins: { legend: { display: false } } }
    });

    const ctx2 = document.getElementById('categoryChart').getContext('2d');
    categoryChart = new Chart(ctx2, {
        type: 'doughnut',
        data: {
            labels: ['Electronics', 'Collectibles', 'Fashion', 'Other'],
            datasets: [{
                data: [1, 1, 1, 1],
                backgroundColor: ['#6366f1', '#10b981', '#f59e0b', '#3b82f6']
            }]
        }
    });
}

// --- Data Fetching ---
async function loadDashboardStats() {
    try {
        // Fetch real-time counts
        const statsRes = await fetch(`${API_BASE_URL}/admin/stats`);
        const stats = await statsRes.json();

        const res = await fetch(`${API_BASE_URL}/products`);
        const products = await res.json();

        // Calculate pending approvals
        const pending = products.filter(p => !p.is_approved).length;

        // Calculate daily revenue
        const today = new Date().toISOString().split('T')[0];
        const dailyRev = products
            .filter(p => p.winner && p.end_time.startsWith(today))
            .reduce((sum, p) => sum + parseFloat(p.current_bid), 0);

        document.getElementById("totalUsers").textContent = stats.totalUsers || 0;
        document.getElementById("activeAuctions").textContent = stats.activeAuctions || 0;
        document.getElementById("pendingApprovals").textContent = pending;
        document.getElementById("dailyRevenue").textContent = `₹${dailyRev.toLocaleString()}`;

        // Update Charts
        updateCharts(products);

        // Load recent bids
        const bidsRes = await fetch(`${API_BASE_URL}/admin/recent-bids`);
        const bids = await bidsRes.json();
        renderBids(bids.slice(0, 10));
    } catch (err) {
        console.error("Dashboard stats error:", err);
    }
}

function updateCharts(products) {
    // 1. Extract unique categories from actual data
    const categoryCounts = {};
    products.forEach(p => {
        const cat = p.category || 'Other';
        categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });

    const labels = Object.keys(categoryCounts);
    const data = Object.values(categoryCounts);

    // 2. Predefined colors (add more if needed)
    const colorPalette = [
        '#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
        '#ec4899', '#06b6d4', '#f97316', '#14b8a6', '#64748b',
        '#d946ef', '#84cc16'
    ];

    // 3. Update Chart
    if (categoryChart) {
        categoryChart.data.labels = labels;
        categoryChart.data.datasets[0].data = data;
        // Assign colors cyclically
        categoryChart.data.datasets[0].backgroundColor = labels.map((_, i) => colorPalette[i % colorPalette.length]);
        categoryChart.update();
    }

    // Line chart dummy updates (placeholder)
    if (revenueChart) {
        revenueChart.data.datasets[0].data = [12000, 19000, 15000, 25000, 22000, 30000, 28000];
        revenueChart.update();
    }
}

async function loadLogs() {
    const tbody = document.getElementById('logsBody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="4">Loading...</td></tr>';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/logs`);
        const logs = await res.json();
        tbody.innerHTML = logs.length ? logs.map(log => `
            <tr>
                <td>${new Date(log.timestamp).toLocaleString()}</td>
                <td>${log.admin_user || 'System'}</td>
                <td>${log.action}</td>
                <td>${log.details}</td>
            </tr>
        `).join('') : '<tr><td colspan="4">No logs found.</td></tr>';
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="4">Error loading logs.</td></tr>';
    }
}

async function loadUsers() {
    const tbody = document.getElementById('usersBody');
    tbody.innerHTML = '<tr><td colspan="5">Loading...</td></tr>';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/users`);
        const users = await res.json();
        tbody.innerHTML = users.map(user => {
            const role = (user.role || 'buyer').toLowerCase();
            const roleBadgeClass = role === 'seller' ? 'badge-success' : 'badge-warning';
            const roleLabel = role.charAt(0).toUpperCase() + role.slice(1);
            return `
            <tr>
                <td>${user.username}</td>
                <td><span class="badge ${roleBadgeClass}">${roleLabel}</span></td>
                <td><span class="badge ${user.is_verified_seller ? 'badge-success' : 'badge-warning'}">${user.is_verified_seller ? 'Verified' : 'Not Verified'}</span></td>
                <td><span class="badge badge-success">Active</span></td>
                <td style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                    <button class="btn btn-sm btn-primary" onclick="verifySeller('${user.username}')"
                        style="background:${user.is_verified_seller ? '#10b981' : '#6366f1'}; color:white;">
                        ${user.is_verified_seller ? '✓ Verified' : 'Verify'}
                    </button>
                    <button class="btn btn-sm" onclick="toggleBlock('${user.username}', true)"
                        style="background:#ef4444; color:white;">
                        Block
                    </button>
                </td>
            </tr>`;
        }).join('');
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="5">Error loading users.</td></tr>';
    }
}

async function loadAuctions(filter) {
    const tbody = document.getElementById('auctionsBody');
    tbody.innerHTML = '<tr><td colspan="6">Loading...</td></tr>';
    try {
        const res = await fetch(`${API_BASE_URL}/products?admin=true`);
        let auctions = await res.json();

        if (filter === 'pending') auctions = auctions.filter(a => !a.is_approved);
        if (filter === 'active') auctions = auctions.filter(a => a.is_approved && new Date(a.end_time) > new Date());
        if (filter === 'ended') auctions = auctions.filter(a => a.is_approved && new Date(a.end_time) <= new Date());

        tbody.innerHTML = auctions.map(a => `
            <tr>
                <td>${a.title}</td>
                <td>${a.seller_name}</td>
                <td>₹${a.current_bid}</td>
                <td><span class="badge ${new Date(a.end_time) > new Date() ? 'badge-success' : 'badge-danger'}">${new Date(a.end_time) > new Date() ? 'Active' : 'Ended'}</span></td>
                <td>${new Date(a.end_time).toLocaleString()}</td>
                <td>
                    <div style="display: flex; gap: 5px;">
                        <button class="btn btn-sm btn-primary" onclick="editAuction('${a.id}', '${a.title.replace(/'/g, "\\'")}', ${a.current_bid}, '${a.category}', '${a.image}')">Edit</button>
                        ${!a.is_approved ? `<button class="btn btn-sm btn-primary" onclick="approveProduct('${a.id}', true)">Approve</button>` : ''}
                        <button class="btn btn-sm btn-primary" onclick="restartAuction('${a.id}')">Restart</button>
                        <button class="btn btn-sm btn-primary" onclick="extendAuction('${a.id}')">+10m</button>
                        <button class="btn btn-sm badge-danger" onclick="deleteProduct('${a.id}')">X</button>
                    </div>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="6">Error loading auctions.</td></tr>';
    }
}

async function generateReport(period) {
    const container = document.getElementById('reportContent');
    container.innerHTML = '<p>Generating report...</p>';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/reports/sales/${period}`);
        if (!res.ok) {
            container.innerHTML = '<p style="color:red;">Failed to generate report. Please try again.</p>';
            return;
        }
        const data = await res.json();

        const periodLabel = period === 'daily' ? 'Today' : 'Last 7 Days';
        const breakdown = data.dailyBreakdown || [];

        container.innerHTML = `
            <div style="background: #f8fafc; padding: 20px; border-radius: 8px; margin-bottom: 20px">
                <h4 style="margin-bottom:12px;">Summary — ${periodLabel}</h4>
                <p><strong>Total Sales:</strong> ${data.summary.total_sales}</p>
                <p><strong>Total Revenue:</strong> ₹${data.summary.total_revenue}</p>
                <p><strong>Average Sale:</strong> ₹${Math.round(data.summary.avg_sale || 0)}</p>
            </div>
            ${breakdown.length > 0 ? `
            <table>
                <thead>
                    <tr><th>Date</th><th>Sales</th><th>Revenue</th></tr>
                </thead>
                <tbody>
                    ${breakdown.map(d => `<tr><td>${new Date(d.date).toLocaleDateString()}</td><td>${d.sales}</td><td>₹${d.revenue}</td></tr>`).join('')}
                </tbody>
            </table>` : '<p style="color:#888; margin-top:10px;">No sales data found for this period.</p>'}
            <button class="btn btn-primary" onclick="window.print()" style="margin-top: 20px">Print Report</button>
        `;
    } catch (err) {
        container.innerHTML = '<p style="color:red;">Error generating report. Please check the server connection.</p>';
    }
}

// --- Actions ---
async function toggleBlock(username, isBlocked) {
    if (isBlocked) {
        // Show detailed warning for blocking (permanent deletion)
        const confirmed = confirm(
            `⚠️ WARNING: PERMANENT ACTION\n\n` +
            `Blocking "${username}" will PERMANENTLY DELETE:\n` +
            `• User account\n` +
            `• All bids placed\n` +
            `• All products listed\n` +
            `• Wishlist items\n` +
            `• Support tickets\n\n` +
            `The user will need to sign up again to access the platform.\n\n` +
            `This action CANNOT be undone.\n\n` +
            `Are you absolutely sure you want to proceed?`
        );

        if (!confirmed) return;
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/users/${username}/block`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isBlocked })
        });

        const data = await res.json();

        if (data.success) {
            // Immediately remove the user row from the table (optimistic update)
            const tbody = document.getElementById('usersBody');
            const rows = tbody.querySelectorAll('tr');
            rows.forEach(row => {
                const usernameCell = row.querySelector('td:first-child');
                if (usernameCell && usernameCell.textContent === username) {
                    // Fade out animation
                    row.style.transition = 'opacity 0.3s ease-out';
                    row.style.opacity = '0';

                    // Remove after animation
                    setTimeout(() => {
                        row.remove();

                        // Show success message after removal
                        alert(data.message || `User ${username} has been ${isBlocked ? 'blocked and deleted' : 'updated'} successfully.`);

                        // Refresh the full list to ensure sync
                        loadUsers();
                    }, 300);
                }
            });
        } else {
            alert(data.message || 'Operation failed');
        }
    } catch (err) {
        console.error('Toggle block error:', err);
        alert('Failed to update user status');
    }
}

async function verifySeller(username) {
    const confirmed = confirm(`Are you sure you want to verify "${username}" as a seller?\n\nThis will grant them seller privileges on the platform.`);
    if (!confirmed) return;

    try {
        const res = await fetch(`${API_BASE_URL}/admin/users/${username}/verify-seller`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isVerified: true })
        });

        const data = await res.json();

        if (data.success) {
            alert(`✅ Seller "${username}" has been verified successfully.`);
            loadUsers();
        } else {
            alert(`❌ Failed to verify seller: ${data.message || 'Unknown error'}`);
        }
    } catch (err) {
        console.error('Verify seller error:', err);
        alert('Failed to verify seller. Please try again.');
    }
}

async function approveProduct(id, isApproved) {
    await fetch(`${API_BASE_URL}/admin/products/${id}/approve`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isApproved })
    });
    loadAuctions('all');
}

// --- Edit Modal Functions ---
function editAuction(id, currentTitle, currentPrice, currentCategory, currentImage) {
    document.getElementById('editProductId').value = id;
    document.getElementById('editTitle').value = currentTitle;
    document.getElementById('editPrice').value = currentPrice;
    document.getElementById('editCategory').value = currentCategory || 'Other';
    document.getElementById('editImage').value = currentImage || '';

    document.getElementById('editProductModal').style.display = 'block';
}

function closeEditModal() {
    document.getElementById('editProductModal').style.display = 'none';
}

document.getElementById('editProductForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('editProductId').value;
    const title = document.getElementById('editTitle').value;
    const price = document.getElementById('editPrice').value;
    const category = document.getElementById('editCategory').value;
    const image = document.getElementById('editImage').value;

    try {
        await fetch(`${API_BASE_URL}/admin/products/${id}/edit`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, price, category, image })
        });

        closeEditModal();
        loadAuctions('all');
        alert("Product updated successfully!");
    } catch (err) {
        console.error("Edit error:", err);
        alert("Failed to update product");
    }
});

// Close modal if clicked outside
window.onclick = function (event) {
    const modal = document.getElementById('editProductModal');
    if (event.target == modal) {
        modal.style.display = "none";
    }
}

async function restartAuction(productId) {
    await fetch(`${API_BASE_URL}/admin/restart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId })
    });
    loadAuctions('all');
}

async function extendAuction(productId) {
    await fetch(`${API_BASE_URL}/admin/extend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, minutes: 10 })
    });
    loadAuctions('all');
}

async function endAuction(productId) {
    await fetch(`${API_BASE_URL}/admin/end-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId })
    });
    loadAuctions('all');
}

async function deleteProduct(id) {
    if (!confirm('Are you sure you want to remove this product and all its bids?')) return;
    await fetch(`${API_BASE_URL}/admin/products/${id}`, { method: 'DELETE' });
    loadAuctions('all');
}

// --- Global Controls ---
async function autoRestartAll() {
    const res = await fetch(`${API_BASE_URL}/products`);
    const auctions = await res.json();
    const ended = auctions.filter(a => new Date(a.end_time) < new Date());
    for (const a of ended) {
        await restartAuction(a.id);
    }
    alert(`Restarted ${ended.length} ended auctions.`);
}

async function endAllAuctions() {
    if (!confirm('This will end all active auctions immediately. Continue?')) return;
    const res = await fetch(`${API_BASE_URL}/products`);
    const auctions = await res.json();
    const active = auctions.filter(a => new Date(a.end_time) > new Date());
    for (const a of active) {
        await endAuction(a.id);
    }
    alert(`Ended ${active.length} active auctions.`);
}

async function refreshAllData() {
    loadDashboardStats();
    loadUsers();
    loadAuctions('all');
    alert('All data refreshed!');
}

function printDashboardSummary() {
    window.print();
}

// --- Announcements ---
document.getElementById('announcementForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = document.getElementById('announcementMessage').value;
    const targetRole = document.getElementById('targetRole').value;

    const res = await fetch(`${API_BASE_URL}/admin/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, targetRole })
    });
    if (res.ok) {
        alert('Announcement posted system-wide!');
        document.getElementById('announcementMessage').value = '';
    }
});

// --- Real-time ---
function setupSocketListeners() {
    socket.on('bidPlaced', (data) => {
        loadDashboardStats(); // Refresh bids
    });
    socket.on('newProductAdded', () => {
        loadDashboardStats();
    });
}

function renderBids(bids) {
    const tbody = document.getElementById('bidsBody');
    tbody.innerHTML = bids.map(bid => `
        <tr>
            <td>${new Date(bid.time).toLocaleTimeString()}</td>
            <td>${bid.user}</td>
            <td>${bid.product_title}</td>
            <td>₹${bid.amount}</td>
            <td><span class="badge badge-success">Active</span></td>
        </tr>
    `).join('');
}

function updateTheme() {
    // Shared theme helper if exists, otherwise placeholder
    const theme = localStorage.getItem('theme') || 'light';
    if (theme === 'dark') {
        document.body.classList.add('dark-mode');
        // Add specific dark styles for admin if needed
    }
}
