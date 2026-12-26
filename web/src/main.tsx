import { Component, StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './StagingApp'
import OriginalAccountPreview from './OriginalAccountPreview'
import ReleaseRecoveryGate from './ReleaseRecoveryGate'
import ApkUpdatePanel from './ApkUpdatePanel'
import OtaReadyNotice from './OtaReadyNotice'
import {startTranslationWarmup} from './originalTranslation'
import './styles.css'
import './native-lab.css'
import './stage-theme.css'
import './mobile-shell.css'
import './student-jewel-theme.css'
import {initializeMobile,markMobileReady,isStudentRelease} from './mobileRuntime'
import {applyStoredTheme} from './originalSettingsApi'

// A rendering failure must never leave a student facing a blank page.
class StartupBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="auth-shell" dir="rtl">
        <section className="auth-card" role="alert">
          <h1>تعذر فتح Student</h1>
          <p>حدث خطأ في تحميل الواجهة. أعد المحاولة أو افتح الموقع مباشرة في متصفحك.</p>
          <button className="primary-button" onClick={() => window.location.reload()}>إعادة المحاولة</button>
        </section>
      </main>
    )
  }
}

function HealthyApp(){useEffect(()=>{const timer=window.setTimeout(()=>void markMobileReady(),1800);return()=>clearTimeout(timer)},[]);return isStudentRelease?<ReleaseRecoveryGate><OriginalAccountPreview onBack={()=>{}}/><ApkUpdatePanel automatic/><OtaReadyNotice/></ReleaseRecoveryGate>:<App/>}
document.documentElement.dataset.studentJewel='on'
applyStoredTheme()
void initializeMobile()
startTranslationWarmup()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StartupBoundary><HealthyApp/></StartupBoundary>
  </StrictMode>,
)

