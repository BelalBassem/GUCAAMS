import { Outlet } from 'react-router-dom'
import CampusStage from './CampusStage.jsx'

// The router's root: every page, plus the campus gate above both layouts, so
// the gate can play the walk from the sign-in page into the app and back.
export default function CampusRoot() {
  return (
    <>
      <Outlet />
      <CampusStage />
    </>
  )
}
