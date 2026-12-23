import Link from "next/link";

export default function HomePage() {
  return (
    <div>
      <h1>Prowider</h1>
      <p className="muted">
        Lead generation and automatic distribution across 3 services and 8 providers.
      </p>

      <div className="box">
        <h2>Pages</h2>
        <ul className="list-plain">
          <li>
            <Link href="/request-service">Request Service</Link> - Public customer enquiry form.
          </li>
          <li>
            <Link href="/dashboard">Dashboard</Link> - Common view of all 8 providers with live updates, search, filtering, and pagination.
          </li>
          <li>
            <Link href="/test-tools">Test Tools</Link> - Password-protected controls for concurrency tests, webhook simulations, pending allocations, and notification retries.
          </li>
        </ul>
      </div>

      <div className="box">
        <h2>Distribution Rules</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Service</th>
                <th>Mandatory Providers</th>
                <th>Rotation Pool</th>
                <th>Total Assigned</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Service 1</td>
                <td>Provider 1</td>
                <td>Pick 2 from Providers 2, 3, 4</td>
                <td>3</td>
              </tr>
              <tr>
                <td>Service 2</td>
                <td>Provider 5</td>
                <td>Pick 2 from Providers 6, 7, 8</td>
                <td>3</td>
              </tr>
              <tr>
                <td>Service 3</td>
                <td>Providers 1 and 4</td>
                <td>Pick 1 from Providers 2, 3, 5, 6, 7, 8</td>
                <td>3</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
