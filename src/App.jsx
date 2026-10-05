import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import './App.css'

function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [authLoading, setAuthLoading] = useState(false)
  const [authMessage, setAuthMessage] = useState('')
  const [authError, setAuthError] = useState('')

  const [page, setPage] = useState('dashboard')

  const [intensity, setIntensity] = useState(null)
  const [measuring, setMeasuring] = useState(false)
  const [cameraError, setCameraError] = useState('')

  const [history, setHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')

  const videoRef = useRef(null)
  const streamRef = useRef(null)

  // --------------------------------
  // AUTHENTICATION
  // --------------------------------

  useEffect(() => {
    let mounted = true

    const start = async () => {
      const { data } = await supabase.auth.getSession()

      if (mounted) {
        setSession(data.session)
        setLoading(false)
      }
    }

    start()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession)
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  // --------------------------------
  // LOAD HISTORY
  // --------------------------------

  const loadHistory = async () => {
    if (!session?.user?.id) return

    setHistoryLoading(true)
    setHistoryError('')

    const { data, error } = await supabase
      .from('light_measurements')
      .select('*')
      .eq('user_id', session.user.id)
      .order('measured_at', { ascending: false })
      .limit(100)

    if (error) {
      console.error(error)
      setHistoryError('Unable to load your measurement history.')
      setHistory([])
    } else {
      setHistory(data || [])
    }

    setHistoryLoading(false)
  }

  useEffect(() => {
    if (session?.user?.id) {
      loadHistory()
    } else {
      setHistory([])
    }
  }, [session])

  // --------------------------------
  // SEND OTP
  // --------------------------------

  const sendOtp = async () => {
    if (!email.trim()) {
      setAuthError('Please enter your email address.')
      return
    }

    setAuthLoading(true)
    setAuthError('')
    setAuthMessage('')

    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: true,
      },
    })

    if (error) {
      setAuthError(error.message)
    } else {
      setOtpSent(true)
      setAuthMessage('OTP sent successfully. Check your email.')
    }

    setAuthLoading(false)
  }

  // --------------------------------
  // VERIFY OTP
  // --------------------------------

  const verifyOtp = async () => {
    if (!otp.trim()) {
      setAuthError('Please enter the OTP.')
      return
    }

    setAuthLoading(true)
    setAuthError('')
    setAuthMessage('')

    const { error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: otp.trim(),
      type: 'email',
    })

    if (error) {
      setAuthError(error.message)
    } else {
      setAuthMessage('Login successful.')
      setOtp('')
    }

    setAuthLoading(false)
  }

  const logout = async () => {
    stopCamera()
    await supabase.auth.signOut()

    setSession(null)
    setPage('dashboard')
    setIntensity(null)
    setHistory([])
    setOtpSent(false)
    setEmail('')
    setOtp('')
  }

  // --------------------------------
  // CAMERA
  // --------------------------------

  const startCamera = async () => {
    setCameraError('')

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not supported by this browser.')
        return
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      })

      streamRef.current = stream

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
    } catch (error) {
      console.error(error)
      setCameraError(
        'Camera permission was denied or the camera is unavailable.'
      )
    }
  }

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }

  useEffect(() => {
    if (page === 'measure' && session) {
      startCamera()
    } else {
      stopCamera()
    }

    return () => stopCamera()
  }, [page, session])

  // --------------------------------
  // MEASURE LIGHT
  // --------------------------------

  const measureLight = async () => {
    if (!videoRef.current || !session?.user?.id) {
      setCameraError('Camera is not ready.')
      return
    }

    setMeasuring(true)
    setCameraError('')

    try {
      const video = videoRef.current

      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth || 640
      canvas.height = video.videoHeight || 480

      const context = canvas.getContext('2d', {
        willReadFrequently: true,
      })

      context.drawImage(video, 0, 0, canvas.width, canvas.height)

      const imageData = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height
      )

      const pixels = imageData.data

      let totalBrightness = 0
      let count = 0

      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i]
        const g = pixels[i + 1]
        const b = pixels[i + 2]

        const brightness = 0.299 * r + 0.587 * g + 0.114 * b

        totalBrightness += brightness
        count++
      }

      const averageBrightness =
        count > 0 ? totalBrightness / count : 0

      const calculatedIntensity = Math.round(
        Math.max(0, Math.min(100, (averageBrightness / 255) * 100))
      )

      setIntensity(calculatedIntensity)

      const { error } = await supabase
        .from('light_measurements')
        .insert([
          {
            user_id: session.user.id,
            intensity_value: calculatedIntensity,
            intensity_unit: '%',
            notes: 'Browser camera-based relative light measurement',
          },
        ])

      if (error) {
        console.error(error)
        setCameraError(
          'Measurement calculated, but it could not be saved.'
        )
      } else {
        await loadHistory()
      }
    } catch (error) {
      console.error(error)
      setCameraError('Unable to calculate the light intensity.')
    }

    setMeasuring(false)
  }

  // --------------------------------
  // STATISTICS
  // --------------------------------

  const values = history
    .map((item) => Number(item.intensity_value))
    .filter((value) => !Number.isNaN(value))

  const latest =
    values.length > 0 ? values[0] : null

  const average =
    values.length > 0
      ? Math.round(
          values.reduce((sum, value) => sum + value, 0) /
            values.length
        )
      : null

  const highest =
    values.length > 0 ? Math.max(...values) : null

  const getStatus = (value) => {
    if (value === null) return 'No reading'

    if (value < 25) return 'Low'
    if (value < 60) return 'Moderate'
    if (value < 80) return 'Bright'

    return 'Very Bright'
  }

  // --------------------------------
  // LOGIN SCREEN
  // --------------------------------

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-logo">☀</div>
        <h2>Light Intensity</h2>
        <p>Loading application...</p>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="login-icon">☀</div>

          <h1>Light Intensity</h1>

          <p className="login-subtitle">
            Measurement System
          </p>

          <div className="login-divider"></div>

          <h2>
            {otpSent ? 'Enter OTP' : 'Welcome'}
          </h2>

          <p className="login-description">
  {otpSent
    ? 'Enter the verification code sent to your email address.'
    : 'Sign in securely using your email address.'}
</p>

          {!otpSent ? (
            <>
              <label>Email Address</label>

              <input
                type="email"
                placeholder="Enter your email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />

              <button
                className="primary-button"
                onClick={sendOtp}
                disabled={authLoading}
              >
                {authLoading ? 'Sending...' : 'Send OTP'}
              </button>
            </>
          ) : (
            <>
              <label>Verification OTP</label>

              <input
                className="otp-input"
                type="text"
                inputMode="numeric"
                maxLength="6"
                placeholder="Enter 6-digit OTP"
                value={otp}
                onChange={(e) =>
                  setOtp(e.target.value.replace(/\D/g, ''))
                }
              />

              <button
                className="primary-button"
                onClick={verifyOtp}
                disabled={authLoading}
              >
                {authLoading ? 'Verifying...' : 'Verify & Login'}
              </button>

              <button
                className="text-button"
                onClick={() => {
                  setOtpSent(false)
                  setOtp('')
                  setAuthError('')
                  setAuthMessage('')
                }}
              >
                Change email
              </button>
            </>
          )}

          {authMessage && (
            <div className="success-message">
              {authMessage}
            </div>
          )}

          {authError && (
            <div className="error-message">
              {authError}
            </div>
          )}

          <p className="login-footer">
            Browser-based relative light measurement
          </p>
        </div>
      </div>
    )
  }

  // --------------------------------
  // MAIN APPLICATION
  // --------------------------------

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">☀</div>

          <div>
            <h1>Light Intensity</h1>
            <span>Measurement System</span>
          </div>
        </div>

        <div className="user-section">
          <span className="user-email">
            {session.user.email}
          </span>

          <button
            className="logout-button"
            onClick={logout}
          >
            Logout
          </button>
        </div>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <button
            className={page === 'dashboard' ? 'nav-item active' : 'nav-item'}
            onClick={() => setPage('dashboard')}
          >
            <span>▦</span>
            Dashboard
          </button>

          <button
            className={page === 'measure' ? 'nav-item active' : 'nav-item'}
            onClick={() => setPage('measure')}
          >
            <span>◉</span>
            Measure Light
          </button>

          <button
            className={page === 'history' ? 'nav-item active' : 'nav-item'}
            onClick={() => setPage('history')}
          >
            <span>▤</span>
            History
          </button>

          <div className="sidebar-bottom">
            <div className="project-box">
              <strong>Project</strong>
              <span>Final Year Project</span>
            </div>
          </div>
        </aside>

        <main className="main-content">

          {/* DASHBOARD */}

          {page === 'dashboard' && (
            <>
              <div className="page-heading">
                <div>
                  <h2>Dashboard</h2>
                  <p>
                    Monitor your browser-based light measurements.
                  </p>
                </div>

                <button
                  className="primary-button small"
                  onClick={() => setPage('measure')}
                >
                  + New Measurement
                </button>
              </div>

              <div className="stat-grid">

                <div className="stat-card">
                  <span className="stat-icon">☀</span>
                  <p>Latest Reading</p>
                  <strong>
                  {latest !== null ? latest + '%' : '--'}
                  </strong>
                  <small>
                    {getStatus(latest)}
                  </small>
                </div>

                <div className="stat-card">
                  <span className="stat-icon">▤</span>
                  <p>Total Readings</p>
                  <strong>{history.length}</strong>
                  <small>Saved measurements</small>
                </div>

                <div className="stat-card">
                  <span className="stat-icon">≈</span>
                  <p>Average</p>
                  <strong>
                    {average !== null ? `${average}%` : '--'}
                  </strong>
                  <small>Overall average</small>
                </div>

                <div className="stat-card">
                  <span className="stat-icon">↑</span>
                  <p>Highest</p>
                  <strong>
                    {highest !== null ? `${highest}%` : '--'}
                  </strong>
                  <small>Maximum recorded</small>
                </div>

              </div>

              <div className="dashboard-grid">

                <div className="panel welcome-panel">
                  <div className="panel-icon">☀</div>

                  <h3>Measure Light Intensity</h3>

                  <p>
                    Use your device camera to estimate the relative
                    brightness of the environment.
                  </p>

                  <button
                    className="primary-button"
                    onClick={() => setPage('measure')}
                  >
                    Start Measurement
                  </button>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <div>
                      <h3>Recent Measurements</h3>
                      <p>Your latest saved readings</p>
                    </div>

                    <button
                      className="link-button"
                      onClick={() => setPage('history')}
                    >
                      View All
                    </button>
                  </div>

                  {history.length === 0 ? (
                    <div className="empty-state">
                      <div>☀</div>
                      <p>No measurements yet.</p>
                    </div>
                  ) : (
                    <div className="recent-list">
                      {history.slice(0, 5).map((item) => (
                        <div
                          className="recent-row"
                          key={item.measurement_id}
                        >
                          <div>
                            <strong>
                              {Number(item.intensity_value)}%
                            </strong>

                            <span>
                              {new Date(
                                item.measured_at ||
                                  item.created_at
                              ).toLocaleString()}
                            </span>
                          </div>

                          <span className="status-badge">
                            {getStatus(
                              Number(item.intensity_value)
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>

              <div className="info-banner">
                <span>ⓘ</span>

                <div>
                  <strong>About this measurement</strong>
                  <p>
                    This website uses your device camera to estimate
                    relative brightness from image pixels. It is not a
                    calibrated physical lux meter.
                  </p>
                </div>
              </div>
            </>
          )}

          {/* MEASURE PAGE */}

          {page === 'measure' && (
            <>
              <div className="page-heading">
                <div>
                  <h2>Measure Light</h2>
                  <p>
                    Point your camera toward the area you want to measure.
                  </p>
                </div>
              </div>

              <div className="measure-layout">

                <div className="camera-card">

                  <div className="camera-container">
                    <video
                      ref={videoRef}
                      className="camera-video"
                      autoPlay
                      muted
                      playsInline
                    />

                    {!streamRef.current && (
                      <div className="camera-overlay">
                        <div className="camera-symbol">◎</div>
                        <p>Starting camera...</p>
                      </div>
                    )}
                  </div>

                  {cameraError && (
                    <div className="error-message">
                      {cameraError}
                    </div>
                  )}

                  <button
                    className="primary-button measure-button"
                    onClick={measureLight}
                    disabled={measuring}
                  >
                    {measuring
                      ? 'Calculating...'
                      : 'Measure Light Intensity'}
                  </button>

                </div>

                <div className="result-card">

                  <p className="result-label">
                    CURRENT RESULT
                  </p>

                  <div className="result-value">
                    {intensity !== null
                      ? `${intensity}%`
                      : '--'}
                  </div>

                  <div className="result-status">
                    {intensity !== null
                      ? getStatus(intensity)
                      : 'Waiting for measurement'}
                  </div>

                  <div className="meter">
                    <div
                      className="meter-fill"
                      style={{
                        width: `${intensity || 0}%`,
                      }}
                    ></div>
                  </div>

                  <div className="meter-labels">
                    <span>Low</span>
                    <span>Moderate</span>
                    <span>Bright</span>
                  </div>

                  <div className="result-info">
                    <span>Unit</span>
                    <strong>Relative %</strong>
                  </div>

                  <div className="result-info">
                    <span>Method</span>
                    <strong>Camera RGB</strong>
                  </div>

                </div>

              </div>

              <div className="info-banner">
                <span>ⓘ</span>

                <div>
                  <strong>How it works</strong>
                  <p>
                    The camera captures the current scene. The system
                    analyzes RGB pixel brightness and converts the result
                    into a relative 0–100% brightness value.
                  </p>
                </div>
              </div>
            </>
          )}

          {/* HISTORY */}

          {page === 'history' && (
            <>
              <div className="page-heading">
                <div>
                  <h2>Measurement History</h2>
                  <p>
                    View your previously saved light measurements.
                  </p>
                </div>

                <button
                  className="secondary-button"
                  onClick={loadHistory}
                  disabled={historyLoading}
                >
                  {historyLoading ? 'Refreshing...' : '↻ Refresh'}
                </button>
              </div>

              <div className="panel history-panel">

                {historyError && (
                  <div className="error-message">
                    {historyError}
                  </div>
                )}

                {historyLoading ? (
                  <div className="empty-state">
                    <div>⟳</div>
                    <p>Loading measurements...</p>
                  </div>
                ) : history.length === 0 ? (
                  <div className="empty-state">
                    <div>☀</div>
                    <h3>No measurements found</h3>
                    <p>
                      Take your first measurement to see it here.
                    </p>

                    <button
                      className="primary-button"
                      onClick={() => setPage('measure')}
                    >
                      Take Measurement
                    </button>
                  </div>
                ) : (
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Date & Time</th>
                          <th>Intensity</th>
                          <th>Status</th>
                          <th>Unit</th>
                          <th>Notes</th>
                        </tr>
                      </thead>

                      <tbody>
                        {history.map((item, index) => {
                          const value = Number(
                            item.intensity_value
                          )

                          return (
                            <tr key={item.measurement_id}>
                              <td>{index + 1}</td>

                              <td>
                                {new Date(
                                  item.measured_at ||
                                    item.created_at
                                ).toLocaleString()}
                              </td>

                              <td>
                                <strong>
                                  {value}%
                                </strong>
                              </td>

                              <td>
                                <span className="status-badge">
                                  {getStatus(value)}
                                </span>
                              </td>

                              <td>
                                {item.intensity_unit || '%'}
                              </td>

                              <td>
                                {item.notes ||
                                  'Camera-based measurement'}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

              </div>
            </>
          )}

        </main>
      </div>
    </div>
  )
}

export default App
