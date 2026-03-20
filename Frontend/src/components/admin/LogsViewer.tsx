import { useState, useEffect } from 'react';
import { apiService } from '@/lib/api';
import { LogIn, AlertCircle, Filter, RefreshCw, MapPin, Monitor } from 'lucide-react';

interface SignInLog {
  id: number;
  user_display: string;
  username: string;
  status: string;
  status_display: string;
  ip_address: string | null;
  location: string;
  user_agent: string;
  authentication_method: string;
  auth_method_display: string;
  timestamp: string;
  failure_reason?: string;
}

interface AuditLog {
  id: number;
  performed_by_display: string;
  action: string;
  action_display: string;
  action_target: string;
  action_target_type: string;
  action_target_type_display: string;
  description: string;
  timestamp: string;
}

interface LogStats {
  sign_in_stats: {
    total: number;
    successful: number;
    failed: number;
    auth_methods: Record<string, number>;
  };
  recent_sign_ins: SignInLog[];
  recent_audits: AuditLog[];
}

/** Extract a short browser/OS label from a full user-agent string */
function parseUserAgent(ua: string): string {
  if (!ua) return '';
  // Try to extract browser name
  if (ua.includes('Edg/')) return 'Edge';
  if (ua.includes('Chrome/') && !ua.includes('Edg/')) return 'Chrome';
  if (ua.includes('Firefox/')) return 'Firefox';
  if (ua.includes('Safari/') && !ua.includes('Chrome/')) return 'Safari';
  if (ua.includes('python-httpx') || ua.includes('httpx')) return 'API Client';
  if (ua.includes('PostmanRuntime')) return 'Postman';
  // Fallback: first 20 chars
  return ua.substring(0, 20) + (ua.length > 20 ? '…' : '');
}

export function LogsViewer() {
  const [activeTab, setActiveTab] = useState<'sign-in' | 'audit' | 'stats'>('sign-in');
  const [signInLogs, setSignInLogs] = useState<SignInLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [stats, setStats] = useState<LogStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [logTheme, setLogTheme] = useState<'light' | 'dark'>('light');
  
  // Filters
  const [statusFilter, setStatusFilter] = useState('');
  const [authMethodFilter, setAuthMethodFilter] = useState('');
  const [usernameFilter, setUsernameFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [performedByFilter, setPerformedByFilter] = useState('');
  
  const [limit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  const loadSignInLogs = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.append('status', statusFilter);
      if (authMethodFilter) params.append('auth_method', authMethodFilter);
      if (usernameFilter) params.append('username', usernameFilter);
      params.append('limit', limit.toString());
      params.append('offset', offset.toString());

      const response = await apiService.request(
        `/admin/logs/sign-in/?${params.toString()}`,
        { method: 'GET' }
      );
      
      setSignInLogs(response.results);
      setTotalCount(response.count);
    } catch (err) {
      setError('Failed to load sign-in logs');
      console.error(err);
    }
    setLoading(false);
  };

  const loadAuditLogs = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (actionFilter) params.append('action', actionFilter);
      if (performedByFilter) params.append('performed_by', performedByFilter);
      params.append('limit', limit.toString());
      params.append('offset', offset.toString());

      const response = await apiService.request(
        `/admin/logs/audit/?${params.toString()}`,
        { method: 'GET' }
      );
      
      setAuditLogs(response.results);
      setTotalCount(response.count);
    } catch (err) {
      setError('Failed to load audit logs');
      console.error(err);
    }
    setLoading(false);
  };

  const loadStats = async () => {
    setLoading(true);
    setError('');
    // Load statistics
    try {
      const response = await apiService.request(
        '/admin/logs/stats/',
        { method: 'GET' }
      );
      
      setStats(response);
    } catch (err) {
      setError('Failed to load log statistics');
      console.error(err);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (activeTab === 'sign-in') {
      loadSignInLogs();
    } else if (activeTab === 'audit') {
      loadAuditLogs();
    } else if (activeTab === 'stats') {
      loadStats();
    }
  }, [activeTab, statusFilter, authMethodFilter, usernameFilter, actionFilter, performedByFilter, offset]);

  const handleRefresh = () => {
    setOffset(0);
    if (activeTab === 'sign-in') {
      loadSignInLogs();
    } else if (activeTab === 'audit') {
      loadAuditLogs();
    } else {
      loadStats();
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString();
  };

  const getStatusBadgeClass = (status: string, darkMode = false) => {
    return status === 'success'
      ? darkMode
        ? 'bg-emerald-900/40 text-emerald-200 border border-emerald-700'
        : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
      : darkMode
        ? 'bg-rose-900/40 text-rose-200 border border-rose-700'
        : 'bg-rose-100 text-rose-800 border border-rose-300';
  };

  const getActionBadgeClass = (action: string, darkMode = false) => {
    const actionLower = action.toLowerCase();
    if (actionLower.includes('create')) {
      return darkMode
        ? 'bg-blue-900/40 text-blue-200 border border-blue-700'
        : 'bg-blue-100 text-blue-800 border border-blue-300';
    }
    if (actionLower.includes('update')) {
      return darkMode
        ? 'bg-amber-900/40 text-amber-200 border border-amber-700'
        : 'bg-amber-100 text-amber-800 border border-amber-300';
    }
    if (actionLower.includes('delete')) {
      return darkMode
        ? 'bg-rose-900/40 text-rose-200 border border-rose-700'
        : 'bg-rose-100 text-rose-800 border border-rose-300';
    }
    return darkMode
      ? 'bg-slate-900/60 text-slate-200 border border-slate-700'
      : 'bg-slate-100 text-slate-800 border border-slate-300';
  };

  return (
    <div className="w-full">
      {/* Tabs */}
      <div className="flex border-b-2 border-slate-200 mb-4 sm:mb-6 gap-1 sm:gap-2 overflow-x-auto scrollbar-mobile-hide">
        <button
          onClick={() => setActiveTab('sign-in')}
          className={`px-3 sm:px-6 py-2 sm:py-3 font-semibold border-b-4 transition-all whitespace-nowrap text-sm sm:text-base ${
            activeTab === 'sign-in'
              ? 'border-indigo-600 text-indigo-600 bg-indigo-50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
            <div className="flex items-center gap-1.5 sm:gap-2">
              <LogIn size={16} className="sm:w-5 sm:h-5" />
              <span className="hidden sm:inline">Sign-In Logs</span>
              <span className="sm:hidden">Sign-In</span>
            </div>
          </button>
        <button
          onClick={() => setActiveTab('audit')}
          className={`px-3 sm:px-6 py-2 sm:py-3 font-semibold border-b-4 transition-all whitespace-nowrap text-sm sm:text-base ${
            activeTab === 'audit'
              ? 'border-violet-600 text-violet-600 bg-violet-50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-1.5 sm:gap-2">
            <AlertCircle size={16} className="sm:w-5 sm:h-5" />
            <span className="hidden sm:inline">Audit Logs</span>
            <span className="sm:hidden">Audit</span>
          </div>
        </button>
        <button
          onClick={() => setActiveTab('stats')}
          className={`px-3 sm:px-6 py-2 sm:py-3 font-semibold border-b-4 transition-all whitespace-nowrap text-sm sm:text-base ${
            activeTab === 'stats'
              ? 'border-cyan-600 text-cyan-600 bg-cyan-50'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Filter size={16} className="sm:w-5 sm:h-5" />
            Stats
          </div>
        </button>
      </div>

      {error && (
        <div
          className={`mb-4 p-4 rounded-lg text-sm border flex items-center gap-2 ${
            logTheme === 'dark'
              ? 'bg-rose-950/60 text-rose-200 border-rose-900'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <AlertCircle size={18} />
          {error}
        </div>
      )}

      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 mb-4">
        <div className="flex flex-wrap gap-2">
          {activeTab === 'sign-in' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setOffset(0);
                }}
                className={`px-3 py-2 rounded-md text-sm flex-1 sm:flex-none min-w-0 ${
                  logTheme === 'dark'
                    ? 'bg-slate-900 border border-slate-700 text-slate-100'
                    : 'border border-gray-300'
                }`}
              >
                <option value="">All Statuses</option>
                <option value="success">Success</option>
                <option value="failed">Failed</option>
              </select>
              <select
                value={authMethodFilter}
                onChange={(e) => {
                  setAuthMethodFilter(e.target.value);
                  setOffset(0);
                }}
                className={`px-3 py-2 rounded-md text-sm flex-1 sm:flex-none min-w-0 ${
                  logTheme === 'dark'
                    ? 'bg-slate-900 border border-slate-700 text-slate-100'
                    : 'border border-gray-300'
                }`}
              >
                <option value="">All Methods</option>
                <option value="local">Local</option>
                <option value="azure_ad">Azure AD</option>
                <option value="ldap">LDAP</option>
              </select>
              <input
                type="text"
                placeholder="Username..."
                value={usernameFilter}
                onChange={(e) => {
                  setUsernameFilter(e.target.value);
                  setOffset(0);
                }}
                className={`px-3 py-2 rounded-md text-sm w-full sm:w-auto ${
                  logTheme === 'dark'
                    ? 'bg-slate-900 border border-slate-700 text-slate-100 placeholder-slate-400'
                    : 'border border-gray-300'
                }`}
              />
            </>
          )}
          {activeTab === 'audit' && (
            <>
              <input
                type="text"
                placeholder="Action..."
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setOffset(0);
                }}
                className={`px-3 py-2 rounded-md text-sm flex-1 sm:flex-none min-w-0 ${
                  logTheme === 'dark'
                    ? 'bg-slate-900 border border-slate-700 text-slate-100 placeholder-slate-400'
                    : 'border border-gray-300'
                }`}
              />
              <input
                type="text"
                placeholder="Performed by..."
                value={performedByFilter}
                onChange={(e) => {
                  setPerformedByFilter(e.target.value);
                  setOffset(0);
                }}
                className={`px-3 py-2 rounded-md text-sm flex-1 sm:flex-none min-w-0 ${
                  logTheme === 'dark'
                    ? 'bg-slate-900 border border-slate-700 text-slate-100 placeholder-slate-400'
                    : 'border border-gray-300'
                }`}
              />
            </>
          )}
        </div>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {(activeTab === 'sign-in' || activeTab === 'audit') && (
            <div
              className={`inline-flex rounded-lg border overflow-hidden ${
                logTheme === 'dark' ? 'border-slate-700' : 'border-slate-200'
              }`}
            >
              <button
                onClick={() => setLogTheme('light')}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold ${
                  logTheme === 'light'
                    ? 'bg-slate-900 text-white'
                    : logTheme === 'dark'
                      ? 'bg-slate-950 text-slate-300 hover:text-white'
                      : 'bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                Light
              </button>
              <button
                onClick={() => setLogTheme('dark')}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold ${
                  logTheme === 'dark'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                Dark
              </button>
            </div>
          )}
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="px-3 sm:px-4 py-2 bg-gradient-to-r from-indigo-600 to-violet-600 text-white rounded-lg hover:from-indigo-700 hover:to-violet-700 disabled:from-slate-400 disabled:to-slate-500 flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-semibold shadow-md hover:shadow-lg transition-all tap-target"
          >
            <RefreshCw size={14} className="sm:w-4 sm:h-4" />
            Refresh
          </button>
        </div>
      </div>

      {/* Sign-In Logs Tab */}
      {activeTab === 'sign-in' && (
        <div
          className={`overflow-x-auto rounded-lg border shadow-sm ${
            logTheme === 'dark'
              ? 'border-slate-800 bg-slate-950'
              : 'border-slate-200'
          }`}
        >
          <table className="w-full text-sm">
            <thead
              className={`border-b ${
                logTheme === 'dark'
                  ? 'bg-slate-900 border-slate-800'
                  : 'bg-gradient-to-r from-indigo-50 to-indigo-100 border-indigo-200'
              }`}
            >
              <tr>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>Username</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>Status</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>Method</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>IP Address</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>
                  <div className="flex items-center gap-1"><MapPin size={14} />Location</div>
                </th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>Timestamp</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-indigo-900'}`}>Reason</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className={`px-4 py-8 text-center ${logTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                    Loading...
                  </td>
                </tr>
              ) : signInLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className={`px-4 py-8 text-center italic ${logTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                    No sign-in logs found
                  </td>
                </tr>
              ) : (
                signInLogs.map((log) => (
                  <tr
                    key={log.id}
                    className={`border-b transition-colors ${
                      logTheme === 'dark'
                        ? 'border-slate-800 hover:bg-slate-900/60'
                        : 'border-slate-100 hover:bg-indigo-50'
                    }`}
                  >
                    <td className={`px-4 py-3 font-semibold ${logTheme === 'dark' ? 'text-slate-100' : 'text-slate-900'}`}>{log.username}</td>
                    <td className="px-4 py-3">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${getStatusBadgeClass(log.status, logTheme === 'dark')}`}>
                        {log.status_display}
                      </span>
                    </td>
                    <td className={`px-4 py-3 font-medium ${logTheme === 'dark' ? 'text-slate-200' : 'text-slate-800'}`}>{log.auth_method_display}</td>
                    <td className={`px-4 py-3 ${logTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                      <div className="font-mono text-xs" title={log.user_agent || undefined}>{log.ip_address || 'N/A'}</div>
                      {log.user_agent && (
                        <div className={`text-[10px] mt-0.5 truncate max-w-[160px] ${logTheme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} title={log.user_agent}>
                          <Monitor size={10} className="inline mr-1" />
                          {parseUserAgent(log.user_agent)}
                        </div>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-xs ${logTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>
                      {log.location ? (
                        <span className="flex items-center gap-1">
                          <MapPin size={12} className={logTheme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'} />
                          {log.location}
                        </span>
                      ) : (
                        <span className={logTheme === 'dark' ? 'text-slate-500' : 'text-slate-400'}>—</span>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-xs font-medium ${logTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>{formatDate(log.timestamp)}</td>
                    <td className={`px-4 py-3 text-xs ${logTheme === 'dark' ? 'text-slate-400' : 'text-slate-600'}`}>{log.failure_reason || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Audit Logs Tab */}
      {activeTab === 'audit' && (
        <div
          className={`overflow-x-auto rounded-lg border shadow-sm ${
            logTheme === 'dark'
              ? 'border-slate-800 bg-slate-950'
              : 'border-slate-200'
          }`}
        >
          <table className="w-full text-sm">
            <thead
              className={`border-b ${
                logTheme === 'dark'
                  ? 'bg-slate-900 border-slate-800'
                  : 'bg-gradient-to-r from-violet-50 to-violet-100 border-violet-200'
              }`}
            >
              <tr>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-violet-900'}`}>Action</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-violet-900'}`}>Performed By</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-violet-900'}`}>Target</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-violet-900'}`}>Description</th>
                <th className={`px-4 py-3 text-left font-bold ${logTheme === 'dark' ? 'text-slate-200' : 'text-violet-900'}`}>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className={`px-4 py-8 text-center ${logTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                    Loading...
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className={`px-4 py-8 text-center italic ${logTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                    No audit logs found
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr
                    key={log.id}
                    className={`border-b transition-colors ${
                      logTheme === 'dark'
                        ? 'border-slate-800 hover:bg-slate-900/60'
                        : 'border-slate-100 hover:bg-violet-50'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${getActionBadgeClass(log.action_display, logTheme === 'dark')}`}>
                        {log.action_display}
                      </span>
                    </td>
                    <td className={`px-4 py-3 font-semibold ${logTheme === 'dark' ? 'text-slate-100' : 'text-slate-900'}`}>{log.performed_by_display}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs px-3 py-1 rounded-full font-semibold ${
                          logTheme === 'dark'
                            ? 'bg-slate-800 text-slate-200'
                            : 'bg-slate-200 text-slate-900'
                        }`}
                      >
                        {log.action_target_type_display}
                      </span>
                      <div className={`text-xs mt-1 font-medium ${logTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>{log.action_target}</div>
                    </td>
                    <td className={`px-4 py-3 text-xs font-medium ${logTheme === 'dark' ? 'text-slate-200' : 'text-slate-800'}`}>{log.description}</td>
                    <td className={`px-4 py-3 text-xs whitespace-nowrap font-medium ${logTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'}`}>{formatDate(log.timestamp)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Statistics Tab */}
      {activeTab === 'stats' && stats && (
        <div className="space-y-8">
          {/* Sign-In Stats */}
          <div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 mb-3 sm:mb-4">Sign-In Statistics</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4">
              <div className="p-3 sm:p-6 bg-gradient-to-br from-indigo-50 to-indigo-100 rounded-xl border-2 border-indigo-300 shadow-sm">
                <div className="text-xl sm:text-3xl font-bold text-indigo-700">{stats.sign_in_stats.total}</div>
                <div className="text-xs sm:text-sm font-semibold text-indigo-600 mt-1 sm:mt-2">Total Sign-Ins</div>
              </div>
              <div className="p-3 sm:p-6 bg-gradient-to-br from-emerald-50 to-emerald-100 rounded-xl border-2 border-emerald-300 shadow-sm">
                <div className="text-xl sm:text-3xl font-bold text-emerald-700">{stats.sign_in_stats.successful}</div>
                <div className="text-xs sm:text-sm font-semibold text-emerald-600 mt-1 sm:mt-2">Successful</div>
              </div>
              <div className="p-3 sm:p-6 bg-gradient-to-br from-rose-50 to-rose-100 rounded-xl border-2 border-rose-300 shadow-sm">
                <div className="text-xl sm:text-3xl font-bold text-rose-700">{stats.sign_in_stats.failed}</div>
                <div className="text-xs sm:text-sm font-semibold text-rose-600 mt-1 sm:mt-2">Failed</div>
              </div>
              <div className="p-3 sm:p-6 bg-gradient-to-br from-violet-50 to-violet-100 rounded-xl border-2 border-violet-300 shadow-sm">
                <div className="text-xl sm:text-3xl font-bold text-violet-700">
                  {stats.sign_in_stats.successful > 0
                    ? ((stats.sign_in_stats.successful / stats.sign_in_stats.total) * 100).toFixed(1)
                    : 0}%
                </div>
                <div className="text-xs sm:text-sm font-semibold text-violet-600 mt-1 sm:mt-2">Success Rate</div>
              </div>
            </div>
          </div>

          {/* Auth Methods */}
          <div className="bg-white p-3 sm:p-6 rounded-xl border-2 border-cyan-200 shadow-sm">
            <h3 className="font-bold text-slate-900 mb-3 sm:mb-4 text-base sm:text-lg">Authentication Methods</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4">
              {Object.entries(stats.sign_in_stats.auth_methods).map(([method, count]) => (
                <div key={method} className="p-3 sm:p-4 bg-gradient-to-br from-cyan-50 to-cyan-100 rounded-lg border border-cyan-300">
                  <div className="text-xl sm:text-2xl font-bold text-cyan-700">{count}</div>
                  <div className="text-sm font-semibold text-cyan-600 capitalize mt-1">{method.replace('_', ' ')}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Recent Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            {/* Recent Sign-Ins */}
            <div className="bg-white p-3 sm:p-6 rounded-xl border-2 border-indigo-200 shadow-sm">
              <h3 className="font-bold text-slate-900 mb-3 sm:mb-4 text-base sm:text-lg">Recent Sign-Ins</h3>
              <div className="space-y-3">
                {stats.recent_sign_ins.map((log) => (
                  <div key={log.id} className="p-3 bg-indigo-50 rounded-lg border border-indigo-200 hover:bg-indigo-100 transition-colors">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{log.username}</span>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${getStatusBadgeClass(log.status)}`}>
                        {log.status_display}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-2">
                      {formatDate(log.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Recent Audits */}
            <div className="bg-white p-3 sm:p-6 rounded-xl border-2 border-violet-200 shadow-sm">
              <h3 className="font-bold text-slate-900 mb-3 sm:mb-4 text-base sm:text-lg">Recent Audits</h3>
              <div className="space-y-3">
                {stats.recent_audits.map((log) => (
                  <div key={log.id} className="p-3 bg-violet-50 rounded-lg border border-violet-200 hover:bg-violet-100 transition-colors">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${getActionBadgeClass(log.action_display)}`}>
                        {log.action_display}
                      </span>
                    </div>
                    <div className="text-xs text-slate-700 mt-2 font-medium">
                      {log.performed_by_display}
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      {log.action_target}
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      {formatDate(log.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pagination */}
      {(activeTab === 'sign-in' || activeTab === 'audit') && (
        <div className={`mt-4 flex flex-col sm:flex-row justify-between items-center gap-2 text-sm ${logTheme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
          <div>
            Showing {offset + 1} to {Math.min(offset + limit, totalCount)} of {totalCount} results
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setOffset(Math.max(0, offset - limit))}
              disabled={offset === 0 || loading}
              className={`px-3 py-1 border rounded ${
                logTheme === 'dark'
                  ? 'border-slate-700 text-slate-200 disabled:text-slate-600 disabled:border-slate-800'
                  : 'border-gray-300 disabled:text-gray-400 disabled:border-gray-200'
              }`}
            >
              Previous
            </button>
            <button
              onClick={() => setOffset(offset + limit)}
              disabled={offset + limit >= totalCount || loading}
              className={`px-3 py-1 border rounded ${
                logTheme === 'dark'
                  ? 'border-slate-700 text-slate-200 disabled:text-slate-600 disabled:border-slate-800'
                  : 'border-gray-300 disabled:text-gray-400 disabled:border-gray-200'
              }`}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
