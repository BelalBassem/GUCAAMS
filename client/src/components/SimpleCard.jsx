import dot from '../assets/dot.svg'

function SimpleCard() {
  return (
    <div className="card">
      <img src={dot} alt="" className="card-icon" />
      <h1>A simple page</h1>
    </div>
  )
}

export default SimpleCard
